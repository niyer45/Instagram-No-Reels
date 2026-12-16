import UIKit
import WebKit

/// The Following feed: native Home header that collapses on scroll, the Stories tray hosted
/// in the feed's scroll view over FeedFilter's `[data-instagram-stories-slot]` spacer, the
/// story viewer presented full-screen, and refresh that settles header, tray and posts together.
@MainActor
final class HomePageViewController: WebPageViewController, StoriesTrayHostDelegate {
    private let homeHeader = HomeHeaderView()
    private lazy var tray = StoriesTrayHost(environment: environment, delegate: self)
    private var trayHeight = StoriesTrayHost.defaultHeight
    private var slotTop: CGFloat?
    private var offsetObservation: NSKeyValueObservation?
    /// The presented story viewer (`StoryViewerController` inside the shared full-screen modal container).
    private weak var viewer: ModalContainerController?
    /// Whether the tray document last reported Instagram's story viewer open (it can outlive the container).
    private var trayViewerOpen = false
    private var trayWait: Timer?
    /// A foreground reload that waits until nothing covers Home (story viewer, sheets, alerts; F9).
    private var deferredReloadTimer: Timer?
    /// `reloadWhenNextVisible` left a reload for the next appearance, which wakes without restoring scroll.
    private var reloadPendingOnAppear = false
    /// Scroll offset to restore after an unloaded Home wakes; the first page of the feed is often
    /// too short for it, so the restore follows the feed as it grows (see `DeepRestore`).
    private var deepRestoreTarget: CGFloat?
    private var deepRestore: DeepRestore?
    private var contentSizeObservation: NSKeyValueObservation?
    /// A web dialog is open in the feed document; the header hides so it cannot cover the dialog.
    private var webDialogOpen = false
    private var launchReported = false
    /// Whether the user opened Notifications since the Home document last became ready; Instagram's own indicator in
    /// that document does not update, so the dot stays hidden until the page reloads.
    private var activitySeen = false
    /// Fires once when the feed and its tray (or the login page) are ready to be revealed.
    var onLaunchReady: (() -> Void)?

    // Header collapse state (§3.3): `collapse` is how far the header has slid up, 0...height.
    private var collapse: CGFloat = 0
    private var lastOffset: CGFloat = 0
    /// Scroll travelled in the current direction; hiding or revealing from rest starts past `collapseThreshold`.
    private var travel: CGFloat = 0
    private var heldPull: CGFloat?
    private static let collapseThreshold: CGFloat = 8
    #if DEBUG
    /// Outline capture state: bumped at each ready and refresh start so delayed captures of an older page are skipped.
    private var outlineGeneration = 0
    private var scrolledCaptured = false
    #endif

    init(environment: AppEnvironment, url: URL?) {
        super.init(environment: environment, url: url, placement: .tabRoot(.home))
    }

    deinit {
        // The splash's tray wait must not outlive Home (e.g. a Home root replaced after sign-in).
        guard Thread.isMainThread else { return }
        MainActor.assumeIsolated {
            trayWait?.invalidate()
            deferredReloadTimer?.invalidate()
            deepRestore?.deadline.invalidate()
        }
    }

    override var headerHeight: CGFloat { isLoginContent ? 0 : HomeHeaderView.height }
    override var headerOverlaysContent: Bool { true }
    override var storiesSlot: Bool { true }
    /// The offline banner follows the collapsing header instead of leaving a gap where it was (F12).
    override var bannerTop: CGFloat { view.safeAreaInsets.top + headerHeight - collapse }
    override var currentBoot: UserScripts.Boot {
        var boot = super.currentBoot
        boot.storiesHeight = trayHeight
        return boot
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.scrollView.addSubview(tray)
        loadTray()
        offsetObservation = webView.scrollView.observe(\.contentOffset, options: [.new]) { [weak self] scrollView, _ in
            MainActor.assumeIsolated { self?.scrolled(scrollView) }
        }
        webView.scrollView.panGestureRecognizer.addTarget(self, action: #selector(homePanChanged(_:)))
        onReady = { [weak self] in self?.feedReady() }
        applyHomeTheme()
        #if DEBUG
        HomeDemo.start(on: self)
        #endif
    }

    /// Tab re-tap and Content filters reload refresh the tray with the feed.
    override func reload() {
        // A reload starts at the top: no pending scroll restore, no deferred reload left over.
        deepRestoreTarget = nil
        stopDeepRestore()
        deferredReloadTimer?.invalidate()
        deferredReloadTimer = nil
        super.reload()
        loadTray()
    }

    /// The foreground reload (after a long background) waits while anything is presented: the
    /// story viewer hosts the tray web view, which `reload()` would navigate under it (F9), and a
    /// sheet or alert over Home should not have the page reload behind it.
    override func reloadWhenNextVisible() {
        if isCovered {
            guard deferredReloadTimer == nil else { return }
            deferredReloadTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.retryDeferredReload() }
            }
            return
        }
        if viewIfLoaded?.window == nil {
            // The page will wake without restoring scroll (see WebPageViewController.viewWillAppear).
            reloadPendingOnAppear = true
            deepRestoreTarget = nil
        }
        super.reloadWhenNextVisible()
    }

    /// Something is presented over Home (its own story viewer, or any modal in the window's chain).
    private var isCovered: Bool { viewer != nil || presentedViewController != nil }

    private func retryDeferredReload() {
        guard !isCovered else { return }
        deferredReloadTimer?.invalidate()
        deferredReloadTimer = nil
        reloadWhenNextVisible()
    }

    override func viewWillAppear(_ animated: Bool) {
        if reloadPendingOnAppear {
            reloadPendingOnAppear = false
            deepRestoreTarget = nil
        }
        super.viewWillAppear(animated)
    }

    /// Remembers the feed position so the woken document can be scrolled back past its first page.
    override func hibernate() {
        guard isViewLoaded, !isHibernating else { super.hibernate(); return }
        let offset = webView.scrollView.contentOffset.y
        stopDeepRestore()
        super.hibernate()
        if isHibernating { deepRestoreTarget = !reloadPendingOnAppear && offset > 1 ? offset : nil }
    }

    private func loadTray() {
        trayViewerOpen = false
        tray.load()
    }

    override func installHeader() {
        homeHeader.onActivity = { [weak self] in
            self?.activitySeen = true
            self?.homeHeader.setActivityBadge(false)
            self?.openPath("/accounts/activity/")
        }
        homeHeader.setWordmark(WordmarkShape.cached())
        view.addSubview(homeHeader)
    }

    /// Shows or hides the unread-activity dot under the header heart.
    func setActivityBadge(_ visible: Bool) { homeHeader.setActivityBadge(visible && !activitySeen) }

    private func openPath(_ path: String) {
        guard let url = URL(string: "https://www.instagram.com" + path) else { return }
        environment.router.open(url, from: self)
    }

    override func layoutPage() {
        super.layoutPage()
        let top = view.safeAreaInsets.top
        homeHeader.bounds = CGRect(x: 0, y: 0, width: view.bounds.width, height: HomeHeaderView.height)
        homeHeader.center = CGPoint(x: view.bounds.midX, y: top + HomeHeaderView.height / 2)
        homeHeader.isHidden = isLoginContent
        homeHeader.alpha = webDialogOpen ? 0 : 1
        homeHeader.isUserInteractionEnabled = !webDialogOpen
        view.bringSubviewToFront(homeHeader)
        view.bringSubviewToFront(statusBarBackdrop)
        placeRefreshSpinner()
        layoutTray()
    }

    private func layoutTray() {
        let zoom = max(webView.scrollView.zoomScale, 0.01)
        let y = (slotTop ?? headerHeight) * zoom
        tray.frame = CGRect(x: 0, y: y, width: webView.bounds.width, height: isLoginContent ? 0 : trayHeight * zoom)
        tray.isHidden = isLoginContent || trayHeight == 0
        tray.viewportHeight = webView.bounds.height
    }

    /// The header stays put while pulling, so the spinner belongs in the gap that opens below it.
    /// The refresh control centres its spinner in the pulled distance from the web view's top,
    /// which the header covers; shifting its bounds by the header height moves the spinner into
    /// the gap above the page's (empty) header reservation, as on native Instagram.
    private func placeRefreshSpinner() {
        guard let refresh = webView.scrollView.refreshControl else { return }
        let shift = -headerHeight
        if refresh.bounds.origin.y != shift { refresh.bounds.origin.y = shift }
    }

    override func applyTheme() {
        super.applyTheme()
        applyHomeTheme()
    }

    /// Light pages: the header, glyphs and wordmark follow the window's interface style, which
    /// Theme derives from the page colour; only the surface colour is set here.
    private func applyHomeTheme() {
        homeHeader.backgroundColor = environment.theme.background
        tray.applyTheme(environment.theme.background)
    }

    override func chromeDidChange() {
        super.chromeDidChange()
        view.setNeedsLayout()
    }

    /// A fixed web dialog (share sheet, post menu) would sit under the overlaid header, which can
    /// cover its close control; the header fades out while the dialog is open (web-layer E4).
    override func dialogStateDidChange(open: Bool) {
        super.dialogStateDidChange(open: open)
        guard open != webDialogOpen else { return }
        webDialogOpen = open
        homeHeader.isUserInteractionEnabled = !open
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.homeHeader.alpha = open ? 0 : 1
        }
    }

    // MARK: Header collapse

    /// Called for every content offset change (KVO); sets only the header's transform and alpha.
    private func scrolled(_ scrollView: UIScrollView) {
        // Clamped to the bottom of the content, so the rubber-band bounce past the end of the
        // feed reads as no movement and does not bring the header back (F11).
        let bottom = max(scrollView.contentSize.height - scrollView.bounds.height, 0)
        let y = min(scrollView.contentOffset.y, bottom)
        let dy = y - lastOffset
        lastOffset = y
        placeRefreshSpinner()
        if heldPull != nil || y <= 0 {
            // At the top (and while a refresh holds the pull) the header is fully shown and fixed;
            // the refresh spinner shows in the gap below it.
            travel = 0
            setCollapse(0)
            return
        }
        if dy == 0 { return }
        if (dy > 0) != (travel > 0) { travel = 0 }
        travel += dy
        let height = HomeHeaderView.height
        let atRest = collapse == 0 || collapse == height
        if !atRest || abs(travel) >= Self.collapseThreshold {
            collapse = min(max(collapse + dy, 0), height)
        }
        // Near the top the header can only be pushed up as far as the content has moved.
        setCollapse(min(collapse, y))
        #if DEBUG
        if !scrolledCaptured, collapse >= height, y > 300 {
            scrolledCaptured = true
            captureOutline("scrolled")
        }
        #endif
    }

    private func setCollapse(_ value: CGFloat) {
        let changed = value != collapse
        collapse = value
        homeHeader.transform = CGAffineTransform(translationX: 0, y: -value)
        homeHeader.setCollapse(value / HomeHeaderView.height)
        // The offline banner hangs from the header's bottom edge (`bannerTop`); re-lay it out.
        if changed { view.setNeedsLayout() }
    }

    /// At drag end the header snaps fully shown or fully hidden (by fling direction, else by
    /// how far it is collapsed). It cannot hide while the content is less than its height from the top.
    @objc private func homePanChanged(_ pan: UIPanGestureRecognizer) {
        // The user takes over the scroll position: a pending restore must not fight the drag.
        if pan.state == .began { stopDeepRestore() }
        guard pan.state == .ended || pan.state == .cancelled, heldPull == nil else { return }
        let height = HomeHeaderView.height
        let y = webView.scrollView.contentOffset.y
        guard collapse > 0, collapse < height else { return }
        let velocity = pan.velocity(in: webView.scrollView).y
        var hide = abs(velocity) > 300 ? velocity < 0 : collapse > height / 2
        if y < height { hide = false }
        snapHeader(hidden: hide)
    }

    private func snapHeader(hidden: Bool) {
        let target: CGFloat = hidden ? HomeHeaderView.height : 0
        travel = 0
        UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            self.setCollapse(target)
            // Lays the banner out inside the animation so it moves with the header.
            self.view.layoutIfNeeded()
        }
    }

    /// Re-tapping Home scrolls to top; the header comes back at once, as on native.
    override func scrollToTop() -> Bool {
        let scrolled = super.scrollToTop()
        if scrolled { snapHeader(hidden: false) }
        return scrolled
    }

    // MARK: Refresh hold

    override func refreshWillBegin(hold: CGFloat) {
        #if DEBUG
        outlineGeneration += 1
        captureOutline("refresh-start")
        let generation = outlineGeneration
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            guard let self, self.outlineGeneration == generation, self.isRefreshing else { return }
            self.captureOutline("refresh-loading")
        }
        #endif
        heldPull = hold
        stopDeepRestore()
        setCollapse(0)
        // The snapshot shows the previous tray in place; the live one reloads out of sight.
        tray.alpha = 0
        loadTray()
    }

    override func refreshSettle() {
        setCollapse(0)
        // The live tray stays hidden while the snapshot (old tray and old feed) slides up: the live tray is already at
        // its final place under the header, so showing it now put a second stories row above the sliding snapshot for
        // the whole slide (owner's screen recording, 2026-12-15). It shows when the snapshot has landed on it.
    }

    override func refreshSettleDidLand() {
        UIView.performWithoutAnimation { tray.alpha = 1 }
    }

    override func refreshDidFinish() {
        UIView.performWithoutAnimation { tray.alpha = 1 }
        heldPull = nil
        travel = 0
    }

    // MARK: Bridge

    override func statusDidChange(_ status: FilterStatusPayload) {
        environment.filterStatus.apply(status)
        if status.state != .login, status.feedReady { environment.account.markSignedIn() }
        #if DEBUG
        webView.evaluateJavaScript("typeof window.__instagramFilterDiagnostics === 'function' ? window.__instagramFilterDiagnostics() : null") { result, _ in
            guard let structure = result as? [String: Any] else { return }
            Task { @MainActor in Diagnostics.recordStructure(structure) }
        }
        #endif
    }

    override func pageMessage(_ message: BridgeMessage) {
        if case .storiesSlot(let top) = message {
            slotTop = CGFloat(top)
            layoutTray()
        }
    }

    // MARK: Launch readiness (splash)

    private func feedReady() {
        activitySeen = false
        if let target = deepRestoreTarget {
            deepRestoreTarget = nil
            if !isLoginContent, !isRefreshing { startDeepRestore(to: target) }
        }
        #if DEBUG
        scrolledCaptured = false
        if isRefreshing {
            captureOutline("refresh-end")
        } else {
            outlineGeneration += 1
            let generation = outlineGeneration
            captureOutline("ready")
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self] in
                guard let self, self.outlineGeneration == generation, !self.isRefreshing else { return }
                self.captureOutline("ready-3s")
            }
        }
        #endif
        if isLoginContent || tray.isMeasured { reportLaunchReady(); return }
        trayWait?.invalidate()
        trayWait = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.reportLaunchReady() }
        }
    }

    /// Ends the launch splash once the skeleton's 0.2 s cross-fade (`markReady`) is over, so the
    /// splash fades straight into the feed or login page instead of through the skeleton.
    private func reportLaunchReady() {
        trayWait?.invalidate()
        guard !launchReported else { return }
        launchReported = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.onLaunchReady?() }
    }

    // MARK: Scroll restore after unload (F17)

    /// A woken Home document first holds only the first page of the feed, so the base class's
    /// restore at `ready` is clamped near the top. Each time the content grows (Instagram loads
    /// more posts as the feed nears its end) the offset moves on towards the saved one, for a
    /// bounded time, until it is reached or the user scrolls.
    private struct DeepRestore {
        let target: CGFloat
        /// The offset this restore last set; any other offset means someone else moved the feed.
        var applied: CGFloat
        let deadline: Timer
    }

    private static let deepRestoreLimit: TimeInterval = 8

    private func startDeepRestore(to target: CGFloat) {
        stopDeepRestore()
        let scrollView = webView.scrollView
        let deadline = Timer.scheduledTimer(withTimeInterval: Self.deepRestoreLimit, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.stopDeepRestore() }
        }
        deepRestore = DeepRestore(target: target, applied: scrollView.contentOffset.y, deadline: deadline)
        contentSizeObservation = scrollView.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.continueDeepRestore() }
        }
        continueDeepRestore()
    }

    private func continueDeepRestore() {
        guard let restore = deepRestore else { return }
        let scrollView = webView.scrollView
        let current = scrollView.contentOffset.y
        if scrollView.isTracking || scrollView.isDecelerating || abs(current - restore.applied) > 1 {
            stopDeepRestore()
            return
        }
        let maximum = max(scrollView.contentSize.height - scrollView.bounds.height, 0)
        let next = min(restore.target, maximum)
        if next > current + 1 {
            scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: next), animated: false)
            deepRestore?.applied = scrollView.contentOffset.y
        }
        if next >= restore.target - 1 { stopDeepRestore() }
    }

    private func stopDeepRestore() {
        contentSizeObservation?.invalidate()
        contentSizeObservation = nil
        deepRestore?.deadline.invalidate()
        deepRestore = nil
    }

    #if DEBUG
    /// Writes a sanitized page outline plus native layout numbers (no URLs, text or usernames).
    private func captureOutline(_ capture: String) {
        guard !isLoginContent else { return }
        let script = "window.__instagram&&window.__instagram.outline?window.__instagram.outline():null"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            guard let outline = result as? [String: Any] else { return }
            Task { @MainActor in
                guard let self else { return }
                let scrollView = self.webView.scrollView
                let native: [String: Any] = [
                    "contentOffsetY": Int(scrollView.contentOffset.y.rounded()),
                    "adjustedInsetTop": Int(scrollView.adjustedContentInset.top.rounded()),
                    "webViewFrame": Self.ints(self.webView.frame),
                    "headerCollapse": Double(self.collapse),
                    "headerHeight": Double(HomeHeaderView.height),
                    "trayFrame": Self.ints(self.tray.frame),
                    "trayHidden": self.tray.isHidden,
                    "trayAlpha": Double(self.tray.alpha),
                    "trayMeasured": self.tray.isMeasured,
                    "slotTop": self.slotTop.map { Double($0) as Any } ?? NSNull(),
                    "trayHeight": Double(self.trayHeight),
                    "isReady": self.isReady,
                    "isLoginContent": self.isLoginContent,
                    "refreshingBoot": self.currentBoot.refreshing,
                    "refresh": self.debugRefreshState,
                ]
                Diagnostics.writeOutline(outline, native: native, capture: capture)
            }
        }
    }
    #endif

    // MARK: StoriesTrayHostDelegate

    func trayDidMeasure(height: CGFloat, items: Int) {
        let next = items > 0 ? min(max(height, 40), 190) : 0
        if next != trayHeight {
            trayHeight = next
            environment.webFactory.update(currentBoot, for: webView)
            webView.evaluateJavaScript("window.__instagram&&window.__instagram.layout({storiesHeight:\(Double(next))})", completionHandler: nil)
            layoutTray()
        }
        if isReady { reportLaunchReady() }
    }

    func trayStoryViewer(open: Bool) {
        trayViewerOpen = open
        if open {
            guard viewer == nil else { return }
            let content = StoryViewerController(webView: tray.webView)
            let modal = ModalContainerController(content: content)
            content.onCloseRequest = { [weak self, weak modal] in
                guard let self else { return }
                self.tray.webView.evaluateJavaScript("window.__instagramTray&&window.__instagramTray.closeViewer()", completionHandler: nil)
                // If Instagram's viewer did not close (no close control, no history), dismiss and reset the tray.
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self, weak modal] in
                    guard let self, let modal, self.viewer === modal else { return }
                    self.closeViewer { [weak self] in self?.loadTray() }
                }
            }
            // The container's downward swipe closes Instagram's viewer; the page then reports it closed.
            modal.dismissalHandler = { [weak content] _ in content?.requestClose() }
            viewer = modal
            present(modal, animated: true)
        } else {
            closeViewer(completion: nil)
            // The feed re-scans once the viewer closes (story views can change the page).
            webView.evaluateJavaScript("window.__instagram&&window.__instagram.refresh()", completionHandler: nil)
        }
    }

    func trayNavigate(to url: URL) {
        if viewer != nil {
            closeViewer { [weak self] in
                guard let self else { return }
                self.loadTray()
                self.environment.router.open(url, from: self)
            }
        } else {
            environment.router.open(url, from: self)
        }
    }

    func trayDidCapture(wordmark: WordmarkShape) {
        wordmark.cache()
        homeHeader.setWordmark(wordmark)
    }

    /// Closes the tray's story viewer for navigation from outside Home (a notification tap, F7):
    /// asks Instagram's viewer to close, dismisses the full-screen container and returns the tray
    /// web view to the tray, then calls `completion`. Calls `completion` at once when no viewer is open.
    func closeStoryViewer(completion: (() -> Void)?) {
        guard viewer != nil else { completion?(); return }
        tray.webView.evaluateJavaScript("window.__instagramTray&&window.__instagramTray.closeViewer()", completionHandler: nil)
        closeViewer { [weak self] in
            completion?()
            // If Instagram's viewer did not report itself closed, the tray document still shows a
            // story inside the tray's clip: reload the tray.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                guard let self, self.viewer == nil, self.trayViewerOpen else { return }
                self.loadTray()
            }
        }
    }

    private func closeViewer(completion: (() -> Void)?) {
        guard let viewer else { completion?(); return }
        self.viewer = nil
        let dismiss = { [weak self, weak viewer] in
            guard let viewer, viewer.presentingViewController != nil else {
                self?.tray.reattach()
                completion?()
                return
            }
            viewer.dismiss(animated: true) { [weak self] in
                self?.tray.reattach()
                completion?()
            }
        }
        // A close requested while the container is still animating in runs once it has arrived.
        if viewer.isBeingPresented, let coordinator = viewer.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { _ in dismiss() }
        } else {
            dismiss()
        }
    }
}
