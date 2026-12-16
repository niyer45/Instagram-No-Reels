import UIKit
import Combine

/// The shell's root: one PageNavigationController per tab, retained for the whole session so
/// every tab keeps its page and scroll position, plus the native Instagram tab bar.
///
/// It is a custom container rather than UITabBarController: since iOS 26 the system tab bar is a
/// floating Liquid Glass bar that cannot be made opaque with a hairline, and hiding it changes
/// child safe areas differently across iOS 17–27 (docs/DIRECTION.md §3.1).
@MainActor
final class RootTabBarController: UIViewController {
    private let environment: AppEnvironment
    /// The shared tab bar drawn above every tab; tab stacks hide and show it (`PageNavigationController`).
    let tabBar = InstagramTabBar()
    private(set) var navigations: [TabItem: PageNavigationController] = [:]
    private(set) var selectedTab: TabItem = .home
    private var cancellables = Set<AnyCancellable>()
    private var unreadTimer: Timer?
    /// Fires once when the launch splash should go: the visible tab root is ready, or the user (or a
    /// notification) left Home before it was (`launchReady`).
    var onLaunchReady: (() -> Void)?

    init(environment: AppEnvironment) {
        self.environment = environment
        super.init(nibName: nil, bundle: nil)
        environment.router.shell = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    var selectedNavigation: PageNavigationController {
        if let navigation = navigations[selectedTab] { return navigation }
        let navigation = makeNavigation(selectedTab)
        navigations[selectedTab] = navigation
        return navigation
    }

    var homePage: HomePageViewController? { navigations[.home]?.viewControllers.first as? HomePageViewController }

    /// The view controller new modals present from.
    var topmostPresenter: UIViewController {
        var top: UIViewController = self
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        tabBar.onTap = { [weak self] tab in self?.tapped(tab) }
        view.addSubview(tabBar)
        environment.theme.changes.sink { [weak self] in self?.applyTheme() }.store(in: &cancellables)
        environment.account.$avatar.sink { [weak self] image in self?.tabBar.setAvatar(image) }.store(in: &cancellables)
        // Signed out, the tab bar goes: Instagram's logged-out landing and login pages are the whole app then. Use the
        // emitted value (@Published fires before the store's property changes).
        environment.account.$session.sink { [weak self] session in self?.setTabBarSuppressed(session == .signedOut) }.store(in: &cancellables)
        show(.home)
        #if DEBUG
        if let tab = DebugLaunchOptions.tab { show(tab) }
        if let url = DebugLaunchOptions.openURL {
            DispatchQueue.main.asyncAfter(deadline: .now() + (DebugLaunchOptions.openAfterSeconds ?? 1)) { [weak self] in self?.environment.router.open(url, from: nil) }
        }
        presentDebugSurface()
        #endif
        unreadTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refreshUnread() }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        refreshUnread()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bottom = view.safeAreaInsets.bottom
        tabBar.frame = CGRect(x: 0, y: view.bounds.height - InstagramTabBar.height - bottom, width: view.bounds.width, height: InstagramTabBar.height + bottom)
        navigations[selectedTab]?.view.frame = view.bounds
    }

    override var childForStatusBarStyle: UIViewController? { navigations[selectedTab] }
    override var childForStatusBarHidden: UIViewController? { navigations[selectedTab] }

    private func applyTheme() {
        tabBar.apply(background: environment.theme.background, hairline: environment.theme.hairline)
        view.backgroundColor = environment.theme.background
        view.window?.overrideUserInterfaceStyle = environment.theme.interfaceStyle
    }

    // MARK: Tab bar while signed out

    /// True while the session is known signed out: the tab bar is hidden and takes no space in any tab.
    private(set) var tabBarSuppressed = false

    private func setTabBarSuppressed(_ suppressed: Bool) {
        guard suppressed != tabBarSuppressed else { return }
        tabBarSuppressed = suppressed
        for navigation in navigations.values {
            navigation.additionalSafeAreaInsets.bottom = suppressed ? 0 : InstagramTabBar.height
        }
        navigations[selectedTab]?.updateTabBarVisibility()
    }

    // MARK: Selection

    private func tapped(_ tab: TabItem) {
        if tab == selectedTab { reselect(tab); return }
        Haptics.selection()
        show(tab)
    }

    func select(_ tab: TabItem, popToRoot: Bool) {
        if tab != selectedTab { show(tab) }
        if popToRoot { navigations[tab]?.popToRootViewController(animated: true) }
    }

    private func show(_ tab: TabItem) {
        let previous = navigations[selectedTab]
        selectedTab = tab
        let next = selectedNavigation
        if previous !== next {
            previous?.willMove(toParent: nil)
            previous?.view.removeFromSuperview()
            previous?.removeFromParent()
        }
        if next.parent !== self {
            addChild(next)
            next.additionalSafeAreaInsets.bottom = tabBarSuppressed ? 0 : InstagramTabBar.height
            next.view.frame = view.bounds
            view.insertSubview(next.view, belowSubview: tabBar)
            next.didMove(toParent: self)
        }
        tabBar.select(tab)
        setNeedsStatusBarAppearanceUpdate()
        refreshUnread()
        // The splash waits for Home; once another tab is shown (a notification opening Messages, say),
        // Home is detached and may never report ready, so the new tab's skeleton takes over now.
        if tab != .home { launchReady() }
    }

    /// Instagram's unread-activity dot on the Home header heart, read from the Home page's (hidden)
    /// web header through `window.__instagramTabs.unread()` (docs/DOM-NOTES.md, Notifications).
    /// Tapping the heart clears it; no dot when the page exposes no indicator.
    private func refreshUnread() {
        guard let home = homePage, home.isViewLoaded else { return }
        home.webView.evaluateJavaScript("window.__instagramTabs?window.__instagramTabs.unread():false") { [weak self] result, _ in
            self?.homePage?.setActivityBadge(result as? Bool == true)
        }
    }

    /// Tapping the selected tab: scroll to top; at the top, pop to root; at the root's top,
    /// Home, Messages and Profile refresh with the spinner over the current content, like a pull
    /// (Search does nothing more).
    private func reselect(_ tab: TabItem) {
        let navigation = selectedNavigation
        if let page = navigation.topViewController as? WebPageViewController, page.scrollToTop() { return }
        if navigation.viewControllers.count > 1 { navigation.popToRootViewController(animated: true); return }
        guard tab != .search, let root = navigation.viewControllers.first as? WebPageViewController else { return }
        Haptics.selection()
        root.beginProgrammaticRefresh()
    }

    /// The foreground refresh after a long absence (`SceneDelegate`): on screen, the spinner over the
    /// current feed; otherwise Home reloads the next time it appears.
    func refreshHomeAfterAbsence() {
        guard let home = homePage else { return }
        let onScreen = selectedTab == .home && navigations[.home]?.topViewController === home
            && home.viewIfLoaded?.window != nil && presentedViewController == nil
        if onScreen { home.beginProgrammaticRefresh() } else { home.reloadWhenNextVisible() }
    }

    // MARK: Session changes

    private func makeNavigation(_ tab: TabItem) -> PageNavigationController {
        let root = environment.router.makePage(tab.rootURL(account: environment.account), placement: .tabRoot(tab), environment: environment)
        if let home = root as? HomePageViewController {
            home.onLaunchReady = { [weak self] in self?.launchReady() }
        }
        return PageNavigationController(tab: tab, root: root)
    }

    /// The visible tab's root being ready ends the splash: any tab root but the Home feed, which waits
    /// for its tray as well (`HomePageViewController.onLaunchReady`). That covers the login page that
    /// replaced the feed, and a launch that opened on another tab.
    func pageDidBecomeReady(_ page: WebPageViewController) {
        guard onLaunchReady != nil, case .tabRoot(let tab) = page.placement, tab == selectedTab,
              !(page is HomePageViewController) else { return }
        launchReady()
    }

    private func launchReady() {
        onLaunchReady?()
        onLaunchReady = nil
        if !preloadScheduled {
            preloadScheduled = true
            schedulePreload()
        }
    }

    // MARK: Pre-loading (time to content)

    private var preloadScheduled = false

    /// Once launch has settled, the other tab roots load out of sight one after another (Search, Messages, Profile), so a
    /// tab's first visit shows content at once instead of a 3-6 s skeleton (2026-12-16 measurements), and a spare web
    /// view gets a running web content process for the next push (WebPageFactory.prepareSpare). Signed in only. The
    /// pages load their own roots as on a tap: no thread, story or notifications page is opened in the background
    /// (the inbox list is what the message watcher loads anyway), and an off-screen page reports nothing as seen.
    private func schedulePreload() {
        #if DEBUG
        if DebugLaunchOptions.noPreload { return }
        #endif
        for (index, tab) in [TabItem.search, .messages, .profile].enumerated() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5 + Double(index) * 1.5) { [weak self] in self?.preload(tab) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 6.5) { [weak self] in
            guard let self, self.environment.account.session == .signedIn else { return }
            self.environment.webFactory.prepareSpare()
        }
    }

    private func preload(_ tab: TabItem) {
        guard navigations[tab] == nil, environment.account.session == .signedIn, isViewLoaded else { return }
        let navigation = makeNavigation(tab)
        navigations[tab] = navigation
        navigation.additionalSafeAreaInsets.bottom = tabBarSuppressed ? 0 : InstagramTabBar.height
        // Laid out at the shell's size, so the document starts with the real viewport width.
        navigation.view.frame = view.bounds
        if let root = navigation.topViewController {
            root.loadViewIfNeeded()
            root.view.frame = view.bounds
            root.view.layoutIfNeeded()
        }
        #if DEBUG
        Diagnostics.record("tab-preloaded", labels: ["tab": "\(tab)"])
        #endif
    }

    /// Rebuilds every tab from its root route (after signing in or out).
    func resetTabs() {
        presentedViewController?.dismiss(animated: false)
        for navigation in navigations.values {
            navigation.willMove(toParent: nil)
            navigation.view.removeFromSuperview()
            navigation.removeFromParent()
        }
        navigations = [:]
        environment.filterStatus.reset()
        show(.home)
    }

    func reloadHome() {
        select(.home, popToRoot: true)
        homePage?.reload()
    }

    #if DEBUG
    /// DEBUG-only access to surfaces agents cannot tap to, for simulator screenshots
    /// (`DebugLaunchOptions.surface`, `SHELL_PRESENT`).
    private func presentDebugSurface() {
        guard let surface = DebugLaunchOptions.surface else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self else { return }
            switch surface {
            case .filters: self.environment.router.presentSettings()
            case .profileMenu:
                self.show(.profile)
                (self.navigations[.profile]?.viewControllers.first as? ProfilePageViewController)?.showMenu()
            case .unread: self.homePage?.setActivityBadge(true)
            case .searchIdle:
                self.show(.search)
                (self.navigations[.search]?.viewControllers.first as? SearchPageViewController)?.debugShowIdle(top: 52)
            case .signOut: self.environment.signOut { [weak self] in self?.resetTabs() }
            }
        }
    }
    #endif
}
