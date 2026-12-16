import UIKit
import SwiftUI
import WebKit
import Combine

/// One Instagram page: exactly one WKWebView, a native header for its kind, a skeleton until
/// the page reports `ready`, a native retry state after 20 s or a failed load (retried by
/// itself on reconnect), the "No internet connection" banner, recovery from web content
/// process termination, pull-to-refresh that holds until the replacement is ready, and
/// memory relief: a page that is off screen, deep in its stack or hidden during a memory
/// warning, unloads its document behind a snapshot and reloads it when shown again.
@MainActor
class WebPageViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WebBridgeReceiver {
    /// Where the page lives; decides its header and frame.
    enum Placement: Equatable { case tabRoot(TabItem), pushed, modal }

    let environment: AppEnvironment
    let placement: Placement
    private(set) var url: URL?
    private(set) var route: Route
    private(set) var webTitle = ""
    private(set) var isReady = false
    /// Instagram's login content (a login route, or a page whose filter status says login).
    private(set) var isLoginContent = false
    var kind: RouteKind { isLoginContent ? .login : route.kind }
    var onReady: (() -> Void)?
    /// The inbox's last `inboxState` (message notifications), reported again whenever the inbox comes on screen.
    private var inboxThreads: [InboxThread]?

    /// The page's web view, created on first use. A page unloaded to save memory releases it
    /// (`hibernate`) and gets a new one when it is shown again.
    var webView: WKWebView {
        if let webViewStorage { return webViewStorage }
        let webView = environment.webFactory.makeWebView(boot: currentBoot, receiver: self)
        webViewStorage = webView
        return webView
    }
    private var webViewStorage: WKWebView?
    /// The web view's frame (also the frame of the overlays covering it).
    private var contentFrame = CGRect.zero
    let statusBarBackdrop = UIView()
    private(set) var pageHeader: PageHeaderView?
    private var skeletonHost: UIHostingController<SkeletonView>?
    /// Covers the web view until ready: the skeleton host's view, or a plain surface for kinds without one.
    private var skeletonCover: UIView?
    private var failureHost: UIHostingController<LoadFailureView>?
    private var searchIdleHost: UIHostingController<SearchIdleView>?
    private var searchIdleTop: CGFloat = 0
    private var timeoutTimer: Timer?
    private var offlineBanner: OfflineBanner?
    private var bannerShown = false
    private var isOffline = false
    private var appearances = 0
    /// Covers an unloaded (hibernated) page with its last snapshot until it is ready again.
    private var placeholder: UIImageView?
    /// The page as it looked when last covered (pushed over, tab switched away); kept small.
    private var coverSnapshot: UIImage?
    private var hibernation: Hibernation?
    private var pendingScrollRestore: CGPoint?
    private var reloadWhenVisible = false
    private var hasCommitted = false
    private var rewroteHomeVariant = false
    /// The load timeout was stopped when the app went to the background; it restarts on return.
    private var timeoutPausedInBackground = false
    /// This page's last reported surface colour, applied again whenever the page comes on screen.
    private var lastThemeRGB: [Double]?
    /// The current document reported a signed-in `ready`; later login signals off login routes are ignored.
    private var signedInReady = false
    /// Instagram has a `[role="dialog"]` open in this page (Bridge.js `dialogOpen`, polled until it closes).
    private(set) var isDialogOpen = false
    /// An open dialog reaches the top of the web view or fills it (Bridge.js `dialogState()` = 2), so an overlaid header
    /// would cover it; a popover menu below the header (a post's "…" menu) does not.
    private(set) var isCoveringDialogOpen = false
    private var dialogPoll: Timer?
    private var offsetObservation: NSKeyValueObservation?
    /// Zero-size view tied to the keyboard layout guide, so a keyboard move always lays the page out again.
    private let keyboardTracker = UIView()
    var cancellables = Set<AnyCancellable>()

    /// What an unloaded page needs to come back.
    private struct Hibernation { let url: URL; let offset: CGPoint }
    /// Pages per stack (top first) whose documents stay loaded; deeper pages unload.
    static let liveStackDepth = 4

    private enum RefreshPhase: Equatable { case idle, waitingForRelease, reloading(hold: CGFloat), settling }
    private var refreshPhase = RefreshPhase.idle
    private var refreshSnapshot: UIView?
    /// True from the reload of a refresh until the reveal is sent: the reloading document is kept invisible
    /// (`UserScripts.Boot.refreshing`) behind the snapshot of the previous feed.
    private var refreshHidesDocument = false
    /// Whether the page was ready when the current refresh began (a refresh that fails keeps that document).
    private var readyBeforeRefresh = false
    /// Bumped whenever a pending settle must not run (new refresh, settle started, cancel).
    private var refreshGeneration = 0

    init(environment: AppEnvironment, url: URL?, placement: Placement) {
        self.environment = environment
        self.placement = placement
        self.url = url
        self.route = url.map { Route(url: $0) } ?? Route(kind: placement == .tabRoot(.profile) ? .profile : .other)
        self.isLoginContent = route.kind == .login
        super.init(nibName: nil, bundle: nil)
        #if DEBUG
        timing.mark("created")
        #endif
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    // MARK: Layout policy (overridden by HomePageViewController)

    /// Height of the native header drawn over or above the web view (0 when none).
    /// Root pages hide their header over login content; pushed pages keep the back chevron.
    var headerHeight: CGFloat { pageHeader == nil || (isLoginContent && placement != .pushed) ? 0 : PageHeaderView.height }
    /// Whether the header overlays the web view (Home) instead of sitting above it.
    var headerOverlaysContent: Bool { false }
    var isFullScreen: Bool { placement == .modal }
    var supportsRefresh: Bool { [.home, .profile, .activity, .inbox].contains(route.kind) && placement != .modal }
    var storiesSlot: Bool { false }

    /// Where the "No internet connection" banner's top edge sits when shown (read on every layout pass).
    /// Home overrides it to follow its collapsing header, and asks for a layout as the header moves.
    var bannerTop: CGFloat { (isFullScreen ? 0 : view.safeAreaInsets.top) + headerHeight }

    /// Pages with no header of their own (Search, root pages over login content) move their
    /// content down under the banner instead of letting it cover the top of the page (Search's field).
    private var bannerInsetsContent: Bool { !isFullScreen && !headerOverlaysContent && headerHeight == 0 }

    /// Pages whose composer is Instagram's fixed bottom bar (threads, New message, comments): the web
    /// view ends at the top of the keyboard, so the composer sits on it and follows it down.
    private var tracksKeyboard: Bool {
        placement != .modal && !isLoginContent && (route.kind == .thread || route.kind == .comments || route.identity == "/direct/new/")
    }

    var currentBoot: UserScripts.Boot {
        UserScripts.Boot(role: .page,
                         headerHeight: headerOverlaysContent ? headerHeight : 0,
                         hideChrome: ![RouteKind.login, .stories, .create].contains(kind),
                         storiesSlot: storiesSlot,
                         refreshing: refreshHidesDocument)
    }

    var skeletonLayout: SkeletonLayout? {
        switch route.kind {
        case .home, .post: return .feed
        case .profile: return .profile
        case .search: return .search
        case .inbox, .thread: return .inbox
        case .activity, .likes, .comments, .settings, .other: return .list
        case .login, .stories, .create, .blocked: return nil
        }
    }

    // MARK: Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        #if DEBUG
        timing.mark("viewDidLoad")
        #endif
        view.backgroundColor = environment.theme.background
        installWebView()
        // Start WebKit's work before building the native header and skeleton (launch and push speed).
        startInitialLoad()
        statusBarBackdrop.isUserInteractionEnabled = false
        view.addSubview(statusBarBackdrop)
        installHeader()
        if placement == .modal {
            let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeDismiss(_:)))
            edge.edges = .left
            view.addGestureRecognizer(edge)
        }
        environment.theme.changes.sink { [weak self] in self?.applyTheme() }.store(in: &cancellables)
        showSkeleton()
        // Act on the emitted value, never on a store property read inside the sink.
        environment.connectivity.changes.sink { [weak self] online in self?.connectivityChanged(online: online) }.store(in: &cancellables)
        // Pages that are not on screen (other tabs, pages under the top of a stack) unload on a memory
        // warning. Observed directly: UIKit does not send didReceiveMemoryWarning to the view
        // controllers of tabs the shell has detached.
        NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)
            .sink { [weak self] _ in self?.hibernate() }.store(in: &cancellables)
        // A suspended app's timer would fire the moment it returns; the load gets its full time again instead.
        NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            .sink { [weak self] _ in self?.pauseTimeout() }.store(in: &cancellables)
        NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)
            .sink { [weak self] _ in self?.resumeTimeout() }.store(in: &cancellables)
        // Any keyboard move updates this constraint, which lays the page out again (`tracksKeyboard`).
        keyboardTracker.isUserInteractionEnabled = false
        keyboardTracker.isHidden = true
        keyboardTracker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(keyboardTracker)
        // Measured against the view's bottom edge, not the safe area (see `bottomInset`), so the guide never stands in
        // for the bottom inset while the keyboard is down.
        view.keyboardLayoutGuide.usesBottomSafeArea = false
        NSLayoutConstraint.activate([
            keyboardTracker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboardTracker.widthAnchor.constraint(equalToConstant: 0),
            keyboardTracker.heightAnchor.constraint(equalToConstant: 0),
            keyboardTracker.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
    }

    /// Wires the web view into the page: delegates, bottom of the view stack, native refresh control.
    private func installWebView() {
        webView.navigationDelegate = self
        webView.uiDelegate = self
        view.insertSubview(webView, at: 0)
        if supportsRefresh {
            let refresh = UIRefreshControl()
            refresh.addTarget(self, action: #selector(refreshTriggered), for: .valueChanged)
            webView.scrollView.refreshControl = refresh
            webView.scrollView.panGestureRecognizer.addTarget(self, action: #selector(scrollPanChanged(_:)))
        }
        // The header hairline shows only once the content has scrolled.
        offsetObservation = webView.scrollView.observe(\.contentOffset, options: [.new]) { [weak self] scrollView, _ in
            MainActor.assumeIsolated { self?.updateHairline(scrollView) }
        }
    }

    private func updateHairline(_ scrollView: UIScrollView) {
        guard let header = pageHeader else { return }
        header.setHairlineVisible(scrollView.contentOffset.y + scrollView.adjustedContentInset.top > 0.5)
    }

    private func startInitialLoad() {
        if placement == .tabRoot(.messages) {
            // The inbox title is the signed-in username, which the bridge may report after the page is made.
            environment.account.$username.sink { [weak self] username in self?.updateTitle(ownUsername: username) }.store(in: &cancellables)
        }
        if let url {
            load(url)
        } else if placement == .tabRoot(.profile) {
            // The Profile route needs the signed-in username; wait for the bridge to report it.
            // Use the emitted values: @Published fires in willSet, before the store's properties change.
            environment.account.$username.combineLatest(environment.account.$session).sink { [weak self] username, session in
                guard let self, self.url == nil else { return }
                if let profile = username.flatMap(AccountStore.profileURL(for:)) {
                    self.load(profile)
                } else if session == .signedOut, let login = URL(string: "https://www.instagram.com/accounts/login/") {
                    self.load(login)
                }
            }.store(in: &cancellables)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutPage()
    }

    /// The bottom inset the page ends at. Pages that hide the shell's tab bar (threads, New message, and pages above them)
    /// get `additionalSafeAreaInsets.bottom = -tabBarHeight` from PageNavigationController, but UIKit does not let a negative
    /// additional inset take back the parent's (seen on the simulator, 2026-12-15: the thread's safe-area bottom stayed
    /// 83 pt with -49 additional, so the composer sat 49 pt above the home indicator area with blank space below). Those
    /// pages use the window's own bottom inset (the home indicator) instead.
    private var bottomInset: CGFloat {
        guard additionalSafeAreaInsets.bottom < 0, let window = view.window else { return view.safeAreaInsets.bottom }
        return window.safeAreaInsets.bottom
    }

    override var prefersStatusBarHidden: Bool { isFullScreen }

    func layoutPage() {
        let bounds = view.bounds
        let top = isFullScreen ? 0 : view.safeAreaInsets.top
        var bottom = isFullScreen ? bounds.maxY : bounds.maxY - bottomInset
        if tracksKeyboard {
            // The guide ignores the safe area (viewDidLoad), so while the keyboard is down its top is the view's bottom
            // edge and only a shown keyboard moves the page's bottom up.
            bottom = min(bottom, view.keyboardLayoutGuide.layoutFrame.minY)
        }
        statusBarBackdrop.frame = CGRect(x: 0, y: 0, width: bounds.width, height: top)
        var headerSpace = headerOverlaysContent ? 0 : headerHeight
        if bannerInsetsContent, offlineBanner != nil, bannerShown { headerSpace += OfflineBanner.height }
        contentFrame = CGRect(x: 0, y: top + headerSpace, width: bounds.width, height: max(bottom - top - headerSpace, 0))
        // An unloaded page has released its web view; do not create one just to lay it out.
        webViewStorage?.frame = contentFrame
        // Dragging the conversation down takes the keyboard (and the composer on it) down with the finger.
        if tracksKeyboard, let scrollView = webViewStorage?.scrollView, scrollView.keyboardDismissMode == .none {
            scrollView.keyboardDismissMode = .interactive
        }
        pageHeader?.frame = CGRect(x: 0, y: top, width: bounds.width, height: PageHeaderView.height)
        pageHeader?.isHidden = headerHeight == 0
        for overlay in [skeletonCover, failureHost?.view, placeholder] { overlay?.frame = contentFrame }
        layoutBanner()
        if let idle = searchIdleHost?.view { idle.frame = CGRect(x: 0, y: contentFrame.minY + searchIdleTop + 8, width: bounds.width, height: 240) }
    }

    func applyTheme() {
        let background = environment.theme.background
        view.backgroundColor = background
        statusBarBackdrop.backgroundColor = background
        if let webView = webViewStorage {
            webView.backgroundColor = background
            webView.underPageBackgroundColor = background
            webView.scrollView.backgroundColor = background
        }
        pageHeader?.apply(background: background, hairline: environment.theme.hairline)
        skeletonHost?.rootView = makeSkeleton()
        skeletonCover?.backgroundColor = background
        failureHost?.rootView = makeFailure()
        placeholder?.backgroundColor = background
        offlineBanner?.apply(isDark: environment.theme.isDark)
    }

    // MARK: Header

    func installHeader() {
        let header: PageHeaderView
        switch placement {
        case .modal: return
        case .tabRoot(.home), .tabRoot(.search): return
        case .tabRoot(.messages):
            header = PageHeaderView(showsBack: false)
            header.setTrailing([composeButton()])
        case .tabRoot(.profile):
            // ProfilePageViewController draws its own header; this is only a fallback.
            header = PageHeaderView(showsBack: false)
        case .pushed:
            header = PageHeaderView(showsBack: true)
            header.onBack = { [weak self] in self?.popFromHeader() }
            if route.kind == .inbox { header.setTrailing([composeButton()]) }
        }
        pageHeader = header
        view.addSubview(header)
        updateTitle()
        if let scrollView = webViewStorage?.scrollView { updateHairline(scrollView) }
    }

    /// The header's back button: pops only this page, and never while a push or pop is running.
    private func popFromHeader() {
        guard let navigation = navigationController, navigation.topViewController === self,
              navigation.transitionCoordinator == nil else { return }
        // An in-place web panel (a thread's Details) closes first, back to the conversation.
        if isPanelOpen { closePanel(); return }
        navigation.popViewController(animated: true)
    }

    // MARK: In-place panels

    /// Instagram has an in-place panel open over this page (Bridge.js `panel`: a thread's Details, no route change). The
    /// header then shows the panel's title without the page's actions, and back closes the panel instead of the page.
    private(set) var isPanelOpen = false
    private var panelTitle: PanelTitle?

    private func setPanel(open: Bool, title: PanelTitle?) {
        guard placement == .pushed else { return }
        isPanelOpen = open
        panelTitle = open ? title : nil
        pageHeader?.setTrailingHidden(open)
        updateTitle()
    }

    /// Back on an open panel: clicks Instagram's own back control (Bridge.js `closePanel`); the page reports the
    /// panel closed, which restores the title and actions.
    func closePanel() {
        webViewStorage?.evaluateJavaScript("window.__instagram&&window.__instagram.closePanel()", completionHandler: nil)
    }

    // MARK: Header actions

    /// The web header controls this page's native header stands in for (Bridge.js `headerActions`).
    private var headerActions: [HeaderAction] = []

    /// Draws the page's header actions (a thread's info and call buttons, another profile's "…", New message's "Next") as
    /// trailing header buttons; a tap clicks the web control. Pushed pages only (tab roots draw their own trailing
    /// buttons), and never on the inbox, whose header keeps its compose button.
    private func setHeaderActions(_ actions: [HeaderAction]) {
        guard placement == .pushed, route.kind != .inbox, let header = pageHeader, actions != headerActions else { return }
        headerActions = actions
        header.setTrailing(actions.map(headerButton))
    }

    private func headerButton(_ action: HeaderAction) -> UIButton {
        let run = { [weak self] in
            guard let self, let script = HeaderAction.clickScript(for: action.id) else { return }
            self.webViewStorage?.evaluateJavaScript(script, completionHandler: nil)
        }
        let button: UIButton
        if let title = action.kind.title {
            button = UIButton(type: .system)
            button.setTitle(title, for: .normal)
            button.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.tintColor = UIColor(red: 0, green: 149 / 255, blue: 246 / 255, alpha: 1)
            button.addAction(UIAction { _ in run() }, for: .touchUpInside)
        } else {
            let glyph: Glyph
            switch action.kind {
            case .info: glyph = .info
            case .audioCall: glyph = .phone
            case .videoCall: glyph = .video
            default: glyph = .more
            }
            button = PageHeaderView.iconButton(glyph, label: action.kind.accessibilityLabel, action: run)
        }
        button.accessibilityLabel = action.kind.accessibilityLabel
        button.isEnabled = !action.disabled
        return button
    }

    /// The inbox's "New message" button: opens the composer through the Router.
    private func composeButton() -> UIButton {
        PageHeaderView.iconButton(.compose, label: "New message") { [weak self] in
            guard let self, let url = URL(string: "https://www.instagram.com/direct/new/") else { return }
            self.environment.router.open(url, from: self)
        }
    }

    /// Native titles come from the route table (`Route.title`, fixture-checked); the page's own heading is used for
    /// threads, settings and other pages.
    func updateTitle() { updateTitle(ownUsername: environment.account.username) }

    /// `ownUsername` is passed explicitly so a `$username` subscriber can use the emitted value (the store's property
    /// changes after @Published fires). Never creates a web view (an unloaded page has released its own).
    private func updateTitle(ownUsername: String?) {
        guard let header = pageHeader else { return }
        if isPanelOpen, let panelTitle { header.title = panelTitle.text; return }
        header.title = route.title(query: (webViewStorage?.url ?? url)?.query ?? "", webTitle: webTitle, ownUsername: ownUsername)
    }

    /// Re-evaluates header visibility and web layout after the page kind changes. An unloaded page only
    /// updates its native chrome; its next web view is made with the current boot values.
    func chromeDidChange() {
        if let web = webViewStorage {
            environment.webFactory.update(currentBoot, for: web)
            let boot = currentBoot
            web.evaluateJavaScript("window.__instagram&&window.__instagram.layout({headerHeight:\(Double(boot.headerHeight)),hideChrome:\(boot.hideChrome)})", completionHandler: nil)
        }
        updateTitle()
        view.setNeedsLayout()
    }

    // MARK: Loading and readiness

    func load(_ url: URL) {
        #if DEBUG
        timing.mark("load")
        #endif
        self.url = url
        route = Route(url: url)
        hasCommitted = false
        rewroteHomeVariant = false
        signedInReady = false
        beginLoading()
        #if DEBUG
        if placement == .tabRoot(.home) { Diagnostics.launchMark("home-load") }
        if DebugLaunchOptions.skeletonPreview { timeoutTimer?.invalidate(); return }
        if DebugLaunchOptions.failurePreview { timeoutTimer?.invalidate(); showFailure(); return }
        #endif
        // Home adopts the web view AppEnvironment pre-warmed at launch, already loading this URL.
        let warm = environment.webFactory.claimPrewarmedLoad(of: webView, url: url)
        guard !warm.inProgress else {
            if warm.committed { adoptCommittedDocument() }
            return
        }
        webView.load(URLRequest(url: url))
    }

    /// The pre-warmed document committed before this page became its navigation delegate.
    private func adoptCommittedDocument() {
        hasCommitted = true
        guard let current = webView.url else { return }
        let next = Route(url: current)
        if next != route { route = next; updateTitle() }
        setLoginContent(next.kind == .login)
    }

    /// Reloads with the skeleton up (tab re-tap, retry, Content filters reload, reconnect).
    func reload() {
        if hibernation != nil { wake(restoringScroll: false); return }
        // Before the first commit the web view may still show the spare's empty document (WebPageFactory.prepareSpare).
        let current = hasCommitted ? webView.url : nil
        guard let url = current ?? url else { reloadWithoutURL(); return }
        cancelRefresh()
        beginLoading()
        if current == nil { webView.load(URLRequest(url: url)) } else { webView.reload() }
    }

    /// `reload()` on a page that has no address yet (the Profile tab waiting for the signed-in username).
    /// Puts the skeleton up and restarts the 20 s timeout, so the wait ends in the failure view and its
    /// Retry instead of doing nothing. ProfilePageViewController overrides it to restart username discovery.
    func reloadWithoutURL() {
        cancelRefresh()
        beginLoading()
    }

    /// Refreshes the way a pull does, without the skeleton: the spinner shows at the top, the current
    /// content stays up as a snapshot until the new document is ready (tab re-tap, return after an absence).
    /// Falls back to `reload()` when the page has no refresh control or nothing worth keeping on screen
    /// (not ready, failed, off screen). A page unloaded to save memory wakes the way `reload()` wakes it.
    /// Subclasses that refresh more than the document hook `refreshWillBegin(hold:)`, which runs for
    /// every refresh, pulled or programmatic.
    func beginProgrammaticRefresh() {
        if hibernation != nil { wake(restoringScroll: false); return }
        guard refreshPhase == .idle, isReady, failureHost == nil, viewIfLoaded?.window != nil,
              let web = webViewStorage, let refresh = web.scrollView.refreshControl else {
            if refreshPhase == .idle { reload() }
            return
        }
        let scrollView = web.scrollView
        // The pulled distance a real pull holds: the spinner's height, plus an overlaying header (Home), whose
        // spinner shows in the gap below it.
        let hold = max(refresh.frame.height, 60) + (headerOverlaysContent ? headerHeight : 0)
        refreshPhase = .waitingForRelease
        refresh.beginRefreshing()
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            // As the Home demo's "pull" step does; `performRefresh` reads the hold back from this offset.
            scrollView.setContentOffset(CGPoint(x: 0, y: -hold), animated: false)
        } completion: { [weak self] _ in
            // One more frame so the snapshot sees the pulled layout (as with a real drag).
            DispatchQueue.main.async { self?.performRefresh() }
        }
    }

    /// Refreshes now if on screen, otherwise the next time the page appears (foreground refresh). A page with
    /// content refreshes pull-style (`beginProgrammaticRefresh`); one without reloads behind the skeleton.
    func reloadWhenNextVisible() {
        if viewIfLoaded?.window != nil { beginProgrammaticRefresh() } else { reloadWhenVisible = true }
    }

    private func beginLoading() {
        isReady = false
        // VoiceOver must not reach the half-loaded document under the skeleton.
        webView.accessibilityElementsHidden = true
        hideFailure()
        showSkeleton()
        startTimeout()
    }

    func markReady() {
        guard !isReady else { return }
        isReady = true
        #if DEBUG
        if placement == .tabRoot(.home) { Diagnostics.launchMark("home-ready") }
        #endif
        timeoutTimer?.invalidate()
        hideFailure()
        removePlaceholder()
        restoreScrollIfNeeded()
        webView.accessibilityElementsHidden = false
        if let cover = skeletonCover {
            let host = skeletonHost
            skeletonCover = nil
            skeletonHost = nil
            UIView.animate(withDuration: 0.2, animations: { cover.alpha = 0 }) { _ in
                host?.willMove(toParent: nil)
                cover.removeFromSuperview()
                #if DEBUG
                self.writeTiming()
                #endif
                host?.removeFromParent()
            }
        }
        finishRefreshIfNeeded()
        onReady?()
        environment.router.shell?.pageDidBecomeReady(self)
    }

    private func makeSkeleton() -> SkeletonView {
        SkeletonView(layout: skeletonLayout ?? .list, background: Color(uiColor: environment.theme.background),
                     topInset: headerOverlaysContent ? headerHeight : 0, storiesRow: storiesSlot && !isLoginContent)
    }

    func showSkeleton() {
        guard skeletonCover == nil, refreshPhase == .idle, isViewLoaded else { return }
        let cover: UIView
        if skeletonLayout != nil {
            let host = UIHostingController(rootView: makeSkeleton())
            addChild(host)
            cover = host.view
            skeletonHost = host
        } else {
            // Kinds without a skeleton (login, stories, create) still cover Instagram's own loader, with a spinner so
            // the wait never reads as a blank screen (seen 2026-12-15: "Log in" on the logged-out landing showed black
            // for several seconds before the form).
            cover = UIView()
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.color = .secondaryLabel
            spinner.startAnimating()
            spinner.translatesAutoresizingMaskIntoConstraints = false
            cover.addSubview(spinner)
            NSLayoutConstraint.activate([
                spinner.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
                spinner.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
            ])
        }
        cover.backgroundColor = environment.theme.background
        // Swallows taps: the half-loaded document underneath must not receive them.
        cover.isUserInteractionEnabled = true
        cover.frame = contentFrame
        if let webView = webViewStorage { view.insertSubview(cover, aboveSubview: webView) } else { view.insertSubview(cover, at: 0) }
        skeletonHost?.didMove(toParent: self)
        skeletonCover = cover
        if let header = pageHeader { view.bringSubviewToFront(header) }
    }

    private func pauseTimeout() {
        guard let timer = timeoutTimer, timer.isValid else { return }
        timer.invalidate()
        timeoutTimer = nil
        timeoutPausedInBackground = true
    }

    private func resumeTimeout() {
        guard timeoutPausedInBackground else { return }
        timeoutPausedInBackground = false
        if !isReady { startTimeout() }
    }

    private func startTimeout() {
        timeoutTimer?.invalidate()
        timeoutPausedInBackground = false
        guard hibernation == nil else { return }
        timeoutTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.loadTimedOut() }
        }
    }

    private func loadTimedOut() {
        guard !isReady else { return }
        // Offscreen pages are not rendering frames; give them time once they are visible.
        guard viewIfLoaded?.window != nil else { startTimeout(); return }
        cancelRefresh()
        showFailure()
    }

    /// The failure view's title; by default from the route's kind. ProfilePageViewController keeps
    /// "Couldn't load profile" while its fallback page stands in for the profile.
    var failureTitle: String { LoadFailureView.title(for: route.kind) }

    private func makeFailure() -> LoadFailureView {
        LoadFailureView(title: failureTitle, message: LoadFailureView.message(offline: isOffline),
                        background: Color(uiColor: environment.theme.background),
                        topInset: headerOverlaysContent ? headerHeight : 0) { [weak self] in
            Haptics.selection()
            self?.reload()
        }
    }

    private func showFailure() {
        guard failureHost == nil else { return }
        removePlaceholder()
        let host = UIHostingController(rootView: makeFailure())
        addChild(host)
        view.addSubview(host.view)
        host.didMove(toParent: self)
        host.view.frame = contentFrame
        failureHost = host
        if let header = pageHeader { view.bringSubviewToFront(header) }
        view.setNeedsLayout()
        webView.accessibilityElementsHidden = true
        if viewIfLoaded?.window != nil { UIAccessibility.post(notification: .screenChanged, argument: host.view) }
    }

    private func hideFailure() {
        guard let host = failureHost else { return }
        failureHost = nil
        host.willMove(toParent: nil)
        host.view.removeFromSuperview()
        host.removeFromParent()
    }

    // MARK: Appearance, memory and teardown

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        #if DEBUG
        timing.mark("appear")
        #endif
        appearances += 1
        coverSnapshot = nil
        if hibernation != nil {
            wake(restoringScroll: !reloadWhenVisible)
            reloadWhenVisible = false
        } else if reloadWhenVisible, !isReady || failureHost != nil {
            // Nothing worth keeping on screen: reload behind the skeleton now. A page with content
            // refreshes pull-style once it is on screen (viewDidAppear).
            reloadWhenVisible = false
            reload()
        }
        // Only the page on screen answers a status-bar tap (iOS ignores it when two scroll views claim it).
        webViewStorage?.scrollView.scrollsToTop = true
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Bridge.js does not re-send an unchanged colour, so the page's own colour is applied again here.
        if let lastThemeRGB { environment.theme.update(rgb: lastThemeRGB) }
        if reloadWhenVisible {
            reloadWhenVisible = false
            beginProgrammaticRefresh()
        }
        messagesSeen()
        // Stack cap: only the top `liveStackDepth` pages of this stack keep their documents.
        guard let stack = navigationController?.viewControllers, stack.last === self, stack.count > Self.liveStackDepth else { return }
        for case let page as WebPageViewController in stack.dropLast(Self.liveStackDepth) { page.hibernate() }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        webViewStorage?.scrollView.scrollsToTop = false
        if !isMovingFromParent, !isBeingDismissed { captureCoverSnapshot() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Popped or dismissed for good: stop the document and its timers now, not on deallocation.
        if isMovingFromParent || isBeingDismissed { tearDown() }
    }

    deinit {
        // UIKit releases view controllers on the main thread; elsewhere there is nothing safe to touch.
        guard Thread.isMainThread else { return }
        MainActor.assumeIsolated { tearDown() }
    }

    private func tearDown() {
        timeoutTimer?.invalidate()
        timeoutTimer = nil
        dialogPoll?.invalidate()
        dialogPoll = nil
        webViewStorage?.stopLoading()
    }

    /// Keeps a reduced-size image of the page while another page or tab covers it, for `hibernate`.
    private func captureCoverSnapshot() {
        guard isReady, failureHost == nil, hibernation == nil, webView.bounds.width > 0 else { return }
        let configuration = WKSnapshotConfiguration()
        configuration.afterScreenUpdates = false
        // Half the point width: about 1.5x pixels on a 3x screen, a quarter of a full-size image.
        configuration.snapshotWidth = NSNumber(value: Double(webView.bounds.width / 2))
        let appearance = appearances
        webView.takeSnapshot(with: configuration) { [weak self] image, _ in
            guard let self, let image, self.appearances == appearance, self.hibernation == nil else { return }
            self.coverSnapshot = image
        }
    }

    /// Unloads the document of a page that is not on screen (stack cap, memory warning), leaving its
    /// last snapshot (or its skeleton) in place; it reloads when the page appears again, restoring
    /// the scroll position where the new document is long enough. Releases the web view, or for
    /// pages that must keep it (`releasesWebViewWhenUnloaded`), loads a blank document into it.
    func hibernate() { unload() }

    /// Set only around the `hibernate()` call that follows a web content process termination: the
    /// offset read when the process ended (the scroll view may be reset while unloading).
    private var terminationOffset: CGPoint?

    /// `hibernate`, reporting whether the page was unloaded.
    @discardableResult
    private func unload() -> Bool {
        guard isViewLoaded, hibernation == nil, viewIfLoaded?.window == nil, placement != .modal,
              let current = (hasCommitted ? webViewStorage?.url : nil) ?? url, current.scheme == "https" else { return false }
        hibernation = Hibernation(url: current, offset: terminationOffset ?? webView.scrollView.contentOffset)
        inboxThreads = nil
        timeoutTimer?.invalidate()
        timeoutPausedInBackground = false
        cancelRefresh()
        hideFailure()
        setDialogOpen(false)
        isReady = false
        webView.accessibilityElementsHidden = true
        showPlaceholder()
        let old = webView
        old.stopLoading()
        old.navigationDelegate = nil
        if releasesWebViewWhenUnloaded {
            // Releasing the web view ends its web content process; a new one is made on wake.
            old.uiDelegate = nil
            old.scrollView.refreshControl = nil
            old.removeFromSuperview()
            webViewStorage = nil
        } else {
            // No delegate while blank: the blank document is not a navigation for the page to judge.
            old.loadHTMLString("", baseURL: nil)
        }
        #if DEBUG
        Diagnostics.record("page-unloaded", labels: ["kind": route.kind.rawValue])
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [factory = environment.webFactory] in
            Diagnostics.record("live-web-views", ["count": factory.liveWebViewCount])
        }
        #endif
        return true
    }

    var isHibernating: Bool { hibernation != nil }

    /// Whether unloading releases the web view (ending its process) or only blanks its document.
    /// Subclasses that keep references to the web view or its scroll view (Home: the Stories tray
    /// and the header's scroll observation) must keep it.
    var releasesWebViewWhenUnloaded: Bool { !(self is HomePageViewController) }

    private func wake(restoringScroll: Bool) {
        guard let hibernation else { return }
        self.hibernation = nil
        if webView.superview !== view {
            installWebView()
            applyTheme()
            view.setNeedsLayout()
            view.layoutIfNeeded()
        } else {
            webView.navigationDelegate = self
        }
        let offset = hibernation.offset
        pendingScrollRestore = restoringScroll && offset.y > 1 ? offset : nil
        load(hibernation.url)
    }

    private func showPlaceholder() {
        guard placeholder == nil else { return }
        guard let snapshot = coverSnapshot else { showSkeleton(); return }
        coverSnapshot = nil
        let image = UIImageView(image: snapshot)
        image.contentMode = .scaleAspectFill
        image.clipsToBounds = true
        image.backgroundColor = environment.theme.background
        // Swallows taps meant for the picture: the reloading document underneath must not receive them.
        image.isUserInteractionEnabled = true
        image.isAccessibilityElement = true
        image.accessibilityLabel = "Loading"
        image.frame = contentFrame
        view.insertSubview(image, aboveSubview: skeletonCover ?? webView)
        placeholder = image
    }

    private func removePlaceholder() {
        guard let placeholder else { return }
        self.placeholder = nil
        UIView.animate(withDuration: 0.2, animations: { placeholder.alpha = 0 }) { _ in placeholder.removeFromSuperview() }
    }

    private func restoreScrollIfNeeded() {
        guard let offset = pendingScrollRestore else { return }
        pendingScrollRestore = nil
        let scrollView = webView.scrollView
        let maximum = max(scrollView.contentSize.height - scrollView.bounds.height, 0)
        scrollView.setContentOffset(CGPoint(x: 0, y: min(offset.y, maximum)), animated: false)
    }

    // MARK: Connectivity

    private func connectivityChanged(online: Bool) {
        let wasOffline = isOffline
        isOffline = !online
        setBannerVisible(!online)
        failureHost?.rootView = makeFailure()
        // Back online: a page that failed, or is still waiting for its document, tries again by itself.
        if online, wasOffline, failureHost != nil || (!isReady && hibernation == nil && refreshPhase == .idle) {
            #if DEBUG
            Diagnostics.record("reconnect-retry", labels: ["kind": route.kind.rawValue, "failed": failureHost != nil ? "yes" : "no"])
            #endif
            reload()
        }
    }

    private func setBannerVisible(_ visible: Bool) {
        if visible, offlineBanner == nil {
            let banner = OfflineBanner()
            banner.apply(isDark: environment.theme.isDark)
            offlineBanner = banner
            bannerShown = false
            view.addSubview(banner)
            view.setNeedsLayout()
            view.layoutIfNeeded()
            bannerShown = true
            UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut]) {
                // Pages without a header move their content down with the banner (`bannerInsetsContent`).
                if self.bannerInsetsContent { self.view.setNeedsLayout(); self.view.layoutIfNeeded() } else { self.layoutBanner() }
            }
            if viewIfLoaded?.window != nil {
                UIAccessibility.post(notification: .announcement, argument: OfflineBanner.text)
            }
        } else if !visible, let banner = offlineBanner {
            offlineBanner = nil
            let insets = bannerInsetsContent
            UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseIn], animations: {
                banner.frame.origin.y -= OfflineBanner.height
                if insets { self.view.setNeedsLayout(); self.view.layoutIfNeeded() }
            }, completion: { _ in banner.removeFromSuperview() })
        }
    }

    /// The banner sits under the page's header (or the status bar) at `bannerTop`, above content and
    /// overlays, and slides out from behind the header.
    private func layoutBanner() {
        guard let banner = offlineBanner else { return }
        let top = bannerTop
        banner.frame = CGRect(x: 0, y: bannerShown ? top : top - OfflineBanner.height, width: view.bounds.width, height: OfflineBanner.height)
        view.bringSubviewToFront(banner)
        if let header = pageHeader { view.bringSubviewToFront(header) }
        view.bringSubviewToFront(statusBarBackdrop)
    }

    // MARK: Tab re-selection

    /// Scrolls to top; returns false when the page was already at the top.
    func scrollToTop() -> Bool {
        let scrollView = webView.scrollView
        guard scrollView.contentOffset.y > 1 else { return false }
        scrollView.setContentOffset(.zero, animated: true)
        return true
    }

    // MARK: Pull-to-refresh, held until the new document is ready

    @objc private func refreshTriggered() {
        guard refreshPhase == .idle else {
            // A pull during the settle animation: the control has begun refreshing, but no refresh will run
            // for it, so it must end or the spinner (and its inset) stays for the session.
            if refreshPhase == .settling {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.refreshPhase != .waitingForRelease, !self.isRefreshingDocument else { return }
                    self.webViewStorage?.scrollView.refreshControl?.endRefreshing()
                }
            }
            return
        }
        refreshPhase = .waitingForRelease
        if !webView.scrollView.isDragging { performRefresh() }
    }

    @objc func scrollPanChanged(_ pan: UIPanGestureRecognizer) {
        guard refreshPhase == .waitingForRelease, [.ended, .cancelled, .failed].contains(pan.state) else { return }
        DispatchQueue.main.async { [weak self] in self?.performRefresh() }
    }

    private var isRefreshingDocument: Bool {
        if case .reloading = refreshPhase { return true }
        return false
    }

    /// Starts the held refresh (a released pull, or `beginProgrammaticRefresh`); calls `refreshWillBegin(hold:)`.
    private func performRefresh() {
        guard refreshPhase == .waitingForRelease else { return }
        let hold = max(-webView.scrollView.contentOffset.y, 0)
        let region = CGRect(x: 0, y: hold, width: webView.bounds.width, height: max(webView.bounds.height - hold, 1))
        if let snapshot = webView.resizableSnapshotView(from: region, afterScreenUpdates: false, withCapInsets: .zero) {
            snapshot.frame = region.offsetBy(dx: webView.frame.minX, dy: webView.frame.minY)
            // Swallows taps: the reloading document underneath is invisible but would still receive them.
            snapshot.isUserInteractionEnabled = true
            view.insertSubview(snapshot, aboveSubview: webView)
            refreshSnapshot = snapshot
        }
        refreshPhase = .reloading(hold: hold)
        refreshGeneration += 1
        refreshHidesDocument = true
        readyBeforeRefresh = isReady
        refreshWillBegin(hold: hold)
        isReady = false
        startTimeout()
        // The reloaded document starts hidden: the boot values apply to its next document.
        environment.webFactory.update(currentBoot, for: webView)
        // The old document stays on screen until the new one commits (and WebKit may move or reset its offset):
        // it is hidden at once; the snapshot above already shows it.
        webView.evaluateJavaScript("window.__instagram&&window.__instagram.layout({refreshing:true})", completionHandler: nil)
        #if DEBUG
        // A fixture document (loadHTMLString) would reload the real site; the Home demo re-loads its fixture instead.
        if let reload = debugReloadOverride { reload(); return }
        #endif
        webView.reload()
    }

    private func finishRefreshIfNeeded() {
        guard case .reloading(let hold) = refreshPhase else { return }
        refreshPhase = .settling
        refreshGeneration += 1
        let generation = refreshGeneration
        refreshHidesDocument = false
        guard let web = webViewStorage else { settleRefresh(hold: hold, generation: generation); return }
        // Reveal the new document under the snapshot, and settle once WebKit has painted it (or after 0.3 s regardless).
        environment.webFactory.update(currentBoot, for: web)
        web.evaluateJavaScript("window.__instagram&&window.__instagram.layout({refreshing:false})") { [weak self] _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in self?.settleRefresh(hold: hold, generation: generation) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.settleRefresh(hold: hold, generation: generation) }
    }

    /// Slides the snapshot (and, through `refreshSettle`, the header) up by the held distance, then fades it.
    private func settleRefresh(hold: CGFloat, generation: Int) {
        guard generation == refreshGeneration, refreshPhase == .settling else { return }
        refreshGeneration += 1
        // A cancel (or a cancel then a new refresh) during the animation bumps the generation: the completion
        // must then leave the phase and the hooks alone.
        let settleGeneration = refreshGeneration
        UIView.performWithoutAnimation {
            webView.scrollView.refreshControl?.endRefreshing()
            webView.scrollView.setContentOffset(.zero, animated: false)
            webView.scrollView.layoutIfNeeded()
        }
        let snapshot = refreshSnapshot
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut], animations: {
            snapshot?.transform = CGAffineTransform(translationX: 0, y: -hold)
            self.refreshSettle()
        }, completion: { _ in
            // The snapshot has landed where the live page is: whatever was kept out of sight during the slide (Home's
            // live Stories tray) shows now, under the snapshot that fades.
            if self.refreshGeneration == settleGeneration, self.refreshPhase == .settling { self.refreshSettleDidLand() }
            UIView.animate(withDuration: 0.15, animations: { snapshot?.alpha = 0 }, completion: { _ in
                snapshot?.removeFromSuperview()
                if self.refreshSnapshot === snapshot { self.refreshSnapshot = nil }
                guard self.refreshGeneration == settleGeneration, self.refreshPhase == .settling else { return }
                self.refreshPhase = .idle
                self.refreshDidFinish()
            })
        })
    }

    private func cancelRefresh() {
        // Also clears a spinner left refreshing with no refresh behind it (a pull during the settle).
        webViewStorage?.scrollView.refreshControl?.endRefreshing()
        guard refreshPhase != .idle else { return }
        refreshGeneration += 1
        let wasHiding = refreshHidesDocument
        refreshHidesDocument = false
        refreshSnapshot?.removeFromSuperview()
        refreshSnapshot = nil
        refreshPhase = .idle
        // The document must not stay invisible. Never creates a web view (hibernate may have released it).
        if let web = webViewStorage {
            environment.webFactory.update(currentBoot, for: web)
            if wasHiding { web.evaluateJavaScript("window.__instagram&&window.__instagram.layout({refreshing:false})", completionHandler: nil) }
        }
        refreshDidFinish()
    }

    var isRefreshing: Bool { refreshPhase != .idle && refreshPhase != .waitingForRelease }

    #if DEBUG
    /// Read-only refresh state for outline diagnostics (numbers and enumerated phase only).
    var debugRefreshState: [String: Any] {
        var state: [String: Any] = ["snapshot": refreshSnapshot != nil]
        switch refreshPhase {
        case .idle: state["phase"] = "idle"
        case .waitingForRelease: state["phase"] = "waitingForRelease"
        case .reloading(let hold):
            state["phase"] = "reloading"
            state["hold"] = Double(hold)
        case .settling: state["phase"] = "settling"
        }
        if let frame = refreshSnapshot?.frame { state["snapshotFrame"] = Self.ints(frame) }
        return state
    }

    /// DEBUG harness: replaces `webView.reload()` in a refresh.
    var debugReloadOverride: (() -> Void)?

    /// Drives a real refresh without a touch (Home demo): the caller has set the offset and begun the refresh control.
    func debugPullToRefresh() {
        guard refreshPhase == .idle else { return }
        refreshPhase = .waitingForRelease
        performRefresh()
    }

    static func ints(_ rect: CGRect) -> [Int] {
        [rect.minX, rect.minY, rect.width, rect.height].map { $0.isFinite ? Int($0.rounded()) : 0 }
    }

    // MARK: Page timing (DEBUG)

    /// Time to content of this page's first document (DEBUG): native milestones and the document's own navigation
    /// timing, ms since the page controller was created. Page kind and numbers only.
    let timing = PageTiming()

    /// Writes the record once, when the skeleton has gone; adds the document's navigation and readiness timing.
    private func writeTiming() {
        guard !timing.written else { return }
        timing.mark("revealed")
        timing.written = true
        let placementLabel: String
        switch placement {
        case .tabRoot(let tab): placementLabel = "root-\(tab)"
        case .pushed: placementLabel = "pushed"
        case .modal: placementLabel = "modal"
        }
        let marks = timing.marks
        let created = timing.start
        let kind = route.kind.rawValue
        webViewStorage?.evaluateJavaScript("window.__instagram&&window.__instagram.timing?window.__instagram.timing():null") { result, _ in
            var record: [String: Any] = ["kind": kind, "placement": placementLabel, "native": marks]
            if let web = result as? [String: Any], let origin = web["origin"] as? Double {
                // The document's time origin on the page controller's clock.
                let offset = origin - created.timeIntervalSince1970 * 1000
                var page: [String: Any] = ["origin": Int(offset.rounded())]
                for key in ["responseStart", "responseEnd", "domInteractive", "domContentLoaded", "load", "fcp", "firstTrue", "ready"] {
                    if let value = web[key] as? Double, value > 0 { page[key] = Int((value + offset).rounded()) }
                }
                page["fallback"] = web["fallback"] as? Bool ?? false
                // Bridge.js chrome-scan cost before `ready` (ms of main-thread JS, and how many scans).
                if let cost = web["scanMs"] as? Double { page["scanMs"] = Int(cost) }
                if let scans = web["scans"] as? Double { page["scans"] = Int(scans) }
                record["page"] = page
            }
            Diagnostics.pageTiming(record)
        }
    }

    // MARK: Dialog and blocked-navigation captures (DEBUG)

    /// When each question capture (`dialog-open`, `nav-blocked`) last ran on this page: at most one per 2 s.
    private var lastQuestionCapture: [String: Date] = [:]

    /// Only Home and post pages are of interest (the share sheet and "Add to story" start there).
    private var capturesQuestions: Bool { (route.kind == .home || route.kind == .post) && !isLoginContent }

    private func throttled(_ capture: String) -> Bool {
        let now = Date()
        if let last = lastQuestionCapture[capture], now.timeIntervalSince(last) < 2 { return true }
        lastQuestionCapture[capture] = now
        return false
    }

    /// A `[role="dialog"]` appeared: capture the page outline (with its `dialog` section) once the dialog has rendered.
    private func dialogDidOpen() {
        guard capturesQuestions, !throttled("dialog-open") else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            self?.captureQuestionOutline("dialog-open", extra: [:])
        }
    }

    /// A navigation was dropped or blocked on this page: capture the outline with the link's shape and the decision kind.
    func debugNavigationDropped(url: URL?, decision: String) {
        noteDrop(shape: url.flatMap { RouteShape.of($0.absoluteString) } ?? "<none>", decision: decision)
    }

    private func noteDrop(shape: String, decision: String) {
        guard capturesQuestions, !throttled("nav-blocked") else { return }
        captureQuestionOutline("nav-blocked", extra: ["blocked": ["shape": shape, "decision": decision]])
    }

    private func captureQuestionOutline(_ capture: String, extra: [String: Any]) {
        guard capturesQuestions else { return }
        let script = "window.__instagram&&window.__instagram.outline?window.__instagram.outline():null"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            guard let outline = result as? [String: Any] else { return }
            Task { @MainActor in
                guard let self else { return }
                var native: [String: Any] = [
                    "webViewFrame": Self.ints(self.webView.frame),
                    "isReady": self.isReady,
                    "placement": self.placement == .modal ? "modal" : "inline",
                    "routeKind": self.route.kind.rawValue,
                ]
                for (key, value) in extra { native[key] = value }
                Diagnostics.writeOutline(outline, native: native, capture: capture)
            }
        }
    }
    #endif

    /// Hooks for Home: freeze the header at the held distance, then settle it with the posts. `refreshSettle` runs inside
    /// the slide-up animation, `refreshSettleDidLand` when the snapshot has landed (before it fades), `refreshDidFinish`
    /// when the refresh is over (or cancelled).
    func refreshWillBegin(hold: CGFloat) {}
    func refreshSettle() {}
    func refreshSettleDidLand() {}
    func refreshDidFinish() {}

    /// Message notifications: what this page shows on screen is seen. Bridge.js posts `inboxState` only when it
    /// changes, so an inbox that changed while covered or in another tab is reported again here.
    private func messagesSeen() {
        if route.kind == .thread { environment.messages.threadSeen(route.identity) }
        else if route.kind == .inbox, let inboxThreads { environment.messages.inboxPageDidReport(inboxThreads, visible: true) }
    }

    // MARK: Bridge

    func bridge(didReceive message: BridgeMessage) {
        switch message {
        case .route(let path, _, let title):
            let next = Route(path: path)
            webTitle = title
            if placement == .modal, route.kind == .stories, next.kind != .stories { dismiss(animated: true); return }
            if next != route {
                route = next
                setLoginContent(next.kind == .login)
                inboxThreads = nil
                if viewIfLoaded?.window != nil { messagesSeen() }
            }
            updateTitle()
        case .navigate(let target):
            environment.router.open(target, from: self)
        case .ready(let readyKind):
            #if DEBUG
            timing.mark("readyMessage")
            #endif
            if readyKind == .login {
                if !ignoresLoginSignal {
                    setLoginContent(true)
                    environment.account.markSignedOut()
                }
            } else {
                // Signed-in content: a kind only a session gets, or any content while the session is known signed in.
                if !isLoginContent, SessionEvidence.signsIn(ready: readyKind, route: route) || environment.account.session == .signedIn {
                    signedInReady = true
                }
                environment.router.page(self, didBecomeReady: readyKind)
            }
            markReady()
        case .status(let status):
            // After a signed-in ready, a login status off a login route is a false signal (an "Add account"
            // password dialog, a login link): it must not turn the page into login content or sign out.
            if status.state == .login, ignoresLoginSignal { return }
            setLoginContent(route.kind == .login || status.state == .login)
            if status.state == .login { environment.account.markSignedOut() }
            statusDidChange(status)
        case .theme(let rgb):
            // Only the page on screen sets the shared native surface colour; every page remembers its own
            // and applies it again when it comes back on screen (viewDidAppear).
            lastThemeRGB = rgb
            if viewIfLoaded?.window != nil { environment.theme.update(rgb: rgb) }
        case .avatar(let avatarURL, let username):
            environment.account.update(username: username, avatarURL: avatarURL)
        case .openControls:
            environment.router.presentSettings()
        case .searchIdle(let idle, let top):
            setSearchIdle(idle && route.kind == .search, top: top)
        case .storiesSlot, .storiesTray, .storyViewer, .wordmark:
            pageMessage(message)
        case .searchFocus:
            break
        case .dialogOpen:
            // Covering or not is known after the first poll (Bridge.js `dialogState()`), which runs now.
            setDialogOpen(true, covering: isCoveringDialogOpen)
            pollDialog()
            #if DEBUG
            dialogDidOpen()
            #endif
        case .navBlocked(let shape, let decision):
            #if DEBUG
            noteDrop(shape: shape, decision: decision)
            #else
            _ = (shape, decision)
            #endif
        case .headerActions(let actions):
            setHeaderActions(actions)
        case .panel(let open, let title):
            setPanel(open: open, title: title)
        case .inboxState(let threads):
            // The visible Messages tab's own inbox: those threads are seen (message notifications' baseline).
            if route.kind == .inbox {
                inboxThreads = threads
                environment.messages.inboxPageDidReport(threads, visible: viewIfLoaded?.window != nil)
            }
        }
    }

    /// Filter status for this page (Home records it for the Content filters sheet).
    func statusDidChange(_ status: FilterStatusPayload) {}

    /// The current document has reported a signed-in `ready` and the route is not a login route.
    private var ignoresLoginSignal: Bool { signedInReady && route.kind != .login }

    // MARK: Instagram dialogs

    /// Called when a covering Instagram dialog (one that reaches the top of the web view or fills it; Bridge.js
    /// `dialogState()`) opens in this page, and again when none covers any more. Bridge.js posts `dialogOpen` on Home
    /// and post pages. Home overrides it to hide its overlaid header meanwhile; a popover menu below the header keeps it.
    func dialogStateDidChange(open: Bool) {}

    /// Bridge.js reports only the opening, so an open dialog is polled every 0.5 s (`dialogState()`: 0 none, 1 open,
    /// 2 open and covering) until none remains. A new document, an unload or a teardown closes it.
    private func setDialogOpen(_ open: Bool, covering: Bool = false) {
        if open {
            if dialogPoll == nil {
                dialogPoll = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
                    MainActor.assumeIsolated { self?.pollDialog() }
                }
            }
        } else {
            dialogPoll?.invalidate()
            dialogPoll = nil
        }
        isDialogOpen = open
        let covers = open && covering
        guard covers != isCoveringDialogOpen else { return }
        isCoveringDialogOpen = covers
        dialogStateDidChange(open: covers)
    }

    private func pollDialog() {
        guard let web = webViewStorage, hibernation == nil else { setDialogOpen(false); return }
        let script = "window.__instagram&&window.__instagram.dialogState?window.__instagram.dialogState():(document.querySelector('[role=\"dialog\"]')?2:0)"
        web.evaluateJavaScript(script) { [weak self] result, _ in
            MainActor.assumeIsolated {
                guard let self, self.isDialogOpen else { return }
                let state = (result as? NSNumber)?.intValue ?? 0
                self.setDialogOpen(state > 0, covering: state > 1)
            }
        }
    }

    /// Messages only some pages use (Home: stories slot).
    func pageMessage(_ message: BridgeMessage) {}

    func setLoginContent(_ login: Bool) {
        guard login != isLoginContent else { return }
        isLoginContent = login
        if login { markReady() }
        chromeDidChange()
    }

    private func setSearchIdle(_ idle: Bool, top: CGFloat) {
        searchIdleTop = top
        if idle, searchIdleHost == nil {
            let host = UIHostingController(rootView: SearchIdleView())
            host.view.backgroundColor = .clear
            host.view.isUserInteractionEnabled = false
            addChild(host)
            view.insertSubview(host.view, aboveSubview: webView)
            host.didMove(toParent: self)
            searchIdleHost = host
        } else if !idle, let host = searchIdleHost {
            searchIdleHost = nil
            host.willMove(toParent: nil)
            host.view.removeFromSuperview()
            host.removeFromParent()
        }
        view.setNeedsLayout()
    }

    @objc private func edgeDismiss(_ gesture: UIScreenEdgePanGestureRecognizer) {
        if gesture.state == .recognized { dismiss(animated: true) }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let target = action.request.url else { decisionHandler(.cancel); return }
        // Subframes (login challenges, embeds) never become pages of their own.
        if action.targetFrame?.isMainFrame == false { decisionHandler(.allow); return }
        // Other sites: tapped links open in Safari View Controller; redirects and app links are dropped silently.
        guard RouteDecision.isOfficial(target) else {
            decisionHandler(.cancel)
            environment.router.openExternal(target, userInitiated: action.navigationType == .linkActivated, from: self)
            return
        }
        let policy = InstagramNavigation.decision(for: target, following: [])
        guard policy == .allow else { decisionHandler(.cancel); environment.router.report(policy, url: target, from: self); return }
        let next = Route(url: target)
        if next.kind == .blocked { decisionHandler(.cancel); environment.router.report(.blockReels, url: target, from: self); return }
        if !hasCommitted {
            // The initial load and its redirects stay in this page (e.g. a redirect to login).
            let variant = URLComponents(url: target, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "variant" })?.value ?? "home"
            if placement == .tabRoot(.home), next.kind == .home, variant == "home", !rewroteHomeVariant,
               let following = URL(string: "https://www.instagram.com/?variant=following") {
                rewroteHomeVariant = true
                decisionHandler(.cancel)
                webView.load(URLRequest(url: following))
                return
            }
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .reload || target == webView.url { decisionHandler(.allow); return }
        if RouteDecision.decide(current: webView.url, target: target) == .native {
            decisionHandler(.cancel)
            environment.router.open(target, from: self)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        #if DEBUG
        timing.mark("provisional")
        #endif
        if !isRefreshing && isReady { beginLoading() }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        hasCommitted = true
        #if DEBUG
        timing.mark("commit")
        #endif
        inboxThreads = nil
        signedInReady = false
        setDialogOpen(false)
        if isPanelOpen { setPanel(open: false, title: nil) }
        if let current = webView.url {
            let next = Route(url: current)
            if next != route { route = next; updateTitle() }
            setLoginContent(next.kind == .login)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        #if DEBUG
        timing.mark("finish")
        #endif
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error, provisional: false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error, provisional: true) }

    private func failed(_ error: Error, provisional: Bool) {
        let error = error as NSError
        // Cancelled loads (our own interceptions) and WebKit's "frame load interrupted" are not failures,
        // except that a refresh whose reload was cancelled is over: it must not hold its snapshot until the timeout.
        let cancelled = error.code == NSURLErrorCancelled || (error.domain == "WebKitErrorDomain" && error.code == 102)
        if cancelled, !isRefreshingDocument { return }
        if isRefreshingDocument, provisional, readyBeforeRefresh {
            // The previous document never left: keep it readable (native keeps the feed; the offline banner
            // already says why) instead of covering it with the failure view.
            timeoutTimer?.invalidate()
            cancelRefresh()
            isReady = true
            webView.accessibilityElementsHidden = false
            return
        }
        if cancelled {
            // The new document had committed: it is still loading, now in the open behind the skeleton.
            cancelRefresh()
            showSkeleton()
            return
        }
        timeoutTimer?.invalidate()
        cancelRefresh()
        showFailure()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // An unloaded page reloads when it is shown again.
        guard hibernation == nil else { return }
        let offset = webView.scrollView.contentOffset
        cancelRefresh()
        // Off screen (another tab, under a pushed page): unload behind the snapshot and reload, scroll restored,
        // when the page is shown again, so a background kill of every process does not reload every page at once.
        if viewIfLoaded?.window == nil {
            terminationOffset = offset
            hibernate()
            terminationOffset = nil
            if hibernation != nil { return }
        }
        // On screen: reload now with the skeleton up, and scroll back to where the reader was.
        isReady = false
        webView.accessibilityElementsHidden = true
        hideFailure()
        setDialogOpen(false)
        showSkeleton()
        startTimeout()
        pendingScrollRestore = offset.y > 1 ? offset : nil
        if let current = (hasCommitted ? webView.url : nil) ?? url { webView.load(URLRequest(url: current)) }
    }

    // MARK: WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let target = action.request.url else { return nil }
        if RouteDecision.isOfficial(target) {
            environment.router.open(target, from: self)
        } else {
            environment.router.openExternal(target, userInitiated: action.navigationType == .linkActivated, from: self)
        }
        return nil
    }

    /// Where a JavaScript panel can be shown now: the window's topmost presenter (a page behind a page sheet
    /// is still in the window, but presenting from it would silently fail), or nil. WebKit raises an
    /// exception if a panel's completion handler is released uncalled, so every nil path answers at once.
    private var panelPresenter: UIViewController? {
        guard viewIfLoaded?.window != nil, !isBeingDismissed else { return nil }
        let presenter = environment.router.shell?.topmostPresenter ?? self
        guard presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil, !presenter.isBeingDismissed else { return nil }
        return presenter
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        guard let presenter = panelPresenter else { completionHandler(); return }
        let reply = PanelReply(fallback: ()) { _ in completionHandler() }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in reply.send(()) })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        guard let presenter = panelPresenter else { completionHandler(false); return }
        let reply = PanelReply(fallback: false, completionHandler)
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in reply.send(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in reply.send(true) })
        presenter.present(alert, animated: true)
    }
}

/// A JavaScript panel's completion handler, called exactly once: with the user's answer, or with the
/// fallback if the alert goes away unanswered (its presenter dismissed under it), because WebKit raises
/// an exception when a panel's handler is released uncalled.
@MainActor
private final class PanelReply<Value> {
    private var handler: (@MainActor (Value) -> Void)?
    private let fallback: Value

    init(fallback: Value, _ handler: @escaping @MainActor (Value) -> Void) {
        self.fallback = fallback
        self.handler = handler
    }

    func send(_ value: Value) {
        guard let handler else { return }
        self.handler = nil
        handler(value)
    }

    deinit {
        // Alert actions (and so this reply) are released on the main thread.
        guard let handler, Thread.isMainThread else { return }
        let fallback = self.fallback
        MainActor.assumeIsolated { handler(fallback) }
    }
}
