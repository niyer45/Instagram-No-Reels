import UIKit
import SwiftUI
import Combine
import SafariServices

/// Performs navigations natively: URL -> Route -> Presentation (push, full-screen modal,
/// tab switch, root replacement for login from a tab root or after session loss, or block). A push while a transition
/// runs, or of the page already on top, is dropped. Every page hands off here when
/// Bridge.js or the navigation delegate decides a navigation leaves the current page.
/// Links outside Instagram open in Safari View Controller; Reels and app redirects are dropped silently.
@MainActor
final class Router {
    weak var environment: AppEnvironment? { didSet { observeSession() } }
    weak var shell: RootTabBarController? { didSet { if shell != nil { openPendingMessages() } } }
    /// A notification tap that arrived before the shell existed (cold launch): `thread` nil means just the Messages tab.
    private var pendingMessages: PendingMessages?
    private struct PendingMessages { let thread: String? }
    private var sessionObservation: AnyCancellable?
    private var lastSession: AccountStore.Session?

    func open(_ url: URL, from page: WebPageViewController?) {
        guard RouteDecision.isOfficial(url) else { openExternal(url, userInitiated: false, from: page); return }
        let policy = InstagramNavigation.decision(for: url, following: [])
        guard policy == .allow else { report(policy, url: url, from: page); return }
        guard let shell, let environment else { return }
        let route = Route(url: url)
        let presentation = Presentation(route: route)
        if presentation == .block { report(.blockReels, url: url, from: page); return }

        // A tab root on Instagram's login page opens where Instagram goes after signing in in place. Whether that
        // means a session is decided by what the page then shows (SessionEvidence), never by this navigation; legal
        // and help links from the login page push normally.
        if let page, case .tabRoot = page.placement, page.route.kind == .login, SessionEvidence.opensInPlaceFromLogin(route) {
            page.load(url)
            return
        }
        // From a full-screen page: Home (closing a viewer) just dismisses; anything else dismisses and continues from the
        // selected tab. Another full-screen kind (a story composer opening the story viewer) replaces the page instead of
        // stacking a second modal over it. Returning to the page the modal was presented over (closing the story composer
        // back to the post) only dismisses: that page never left the hierarchy, so a second copy is not pushed.
        if let page, page.placement == .modal, presentation != .fullScreen || route.kind != page.route.kind {
            page.dismiss(animated: true) { [weak self] in
                guard let self, route.kind != .home else { return }
                if let underneath = self.shell?.selectedNavigation.topViewController as? WebPageViewController, underneath.route == route { return }
                self.open(url, from: nil)
            }
            return
        }
        // Whether the session is signed out is decided by evidence from login content (the page's `ready`/`status`),
        // never by this navigation.
        let fromPushedPage = page?.placement == .pushed
        switch presentation.resolved(fromPushedPage: fromPushedPage, signedOut: environment.account.session == .signedOut) {
        case .block:
            report(.blockReels, url: url, from: page)
        case .homeTab:
            shell.select(.home, popToRoot: true)
        case .searchTab:
            shell.select(.search, popToRoot: true)
        case .messagesTab:
            shell.select(.messages, popToRoot: true)
        case .messagesPush:
            if let navigation = page?.navigationController as? PageNavigationController, navigation.tabItem == .messages {
                place(url, route: route, on: navigation, environment: environment)
            } else {
                shell.select(.messages, popToRoot: false)
                let navigation = shell.selectedNavigation
                guard navigation.transitionCoordinator == nil else { return }
                // The thread is already open: switching to it is enough.
                if Self.step(on: navigation, url: url, route: route) == .skip { return }
                // Switch without an animated pop: a pop and a push in flight on one stack corrupt it.
                if navigation.viewControllers.count > 1 { navigation.popToRootViewController(animated: false) }
                place(url, route: route, on: navigation, environment: environment)
            }
        case .push:
            let navigation = (page?.navigationController as? PageNavigationController) ?? shell.selectedNavigation
            place(url, route: route, on: navigation, environment: environment)
        case .fullScreen:
            let modal = ModalContainerController(content: makePage(url, placement: .modal, environment: environment))
            modal.allowsSwipeDismiss = route.dismissesBySwipe
            shell.topmostPresenter.present(modal, animated: true)
        case .replaceRoot:
            let navigation = (page?.navigationController as? PageNavigationController) ?? shell.selectedNavigation
            navigation.setViewControllers([makePage(url, placement: .tabRoot(navigation.tabItem), environment: environment)], animated: false)
        }
    }

    /// Pushes a page for `url` on `navigation`, unless a transition is running there or the same page is already on top
    /// (double taps, a link that both clicks and calls `pushState`); a thread opened from the composer replaces it.
    private func place(_ url: URL, route: Route, on navigation: PageNavigationController, environment: AppEnvironment) {
        guard navigation.transitionCoordinator == nil else { return }
        switch Self.step(on: navigation, url: url, route: route) {
        case .skip:
            return
        case .replaceTop where navigation.viewControllers.count > 1:
            navigation.replaceTop(with: makePage(url, placement: .pushed, environment: environment))
        case .replaceTop, .push:
            navigation.pushViewController(makePage(url, placement: .pushed, environment: environment), animated: true)
        }
    }

    private static func step(on navigation: PageNavigationController, url: URL, route: Route) -> StackStep {
        let top = navigation.topViewController as? WebPageViewController
        return StackStep.step(top: top?.route, topQuery: top?.url?.query, target: route, targetQuery: url.query)
    }

    /// Builds the page for `url`. Callers pass the environment they already hold, so there is no
    /// state in which a page cannot be made (the Router's own reference is weak).
    /// Tab roots get their tab's page class (Home only for the feed itself), also when a root is replaced
    /// (login) or rebuilt after signing in, so Search and Profile keep their own behaviour and header.
    func makePage(_ url: URL?, placement: WebPageViewController.Placement, environment: AppEnvironment) -> WebPageViewController {
        switch placement {
        case .tabRoot(.home) where url.map({ Route(url: $0).kind }) == .home:
            return HomePageViewController(environment: environment, url: url)
        case .tabRoot(.search):
            return SearchPageViewController(environment: environment, url: url, placement: placement)
        case .tabRoot(.profile):
            return ProfilePageViewController(environment: environment, url: url, placement: placement)
        case .tabRoot(.messages):
            let page = WebPageViewController(environment: environment, url: url, placement: placement)
            #if DEBUG
            // The signed-in inbox markup has never been observed: capture its outline when the tab's page is ready.
            page.onReady = { [weak page] in
                guard let page, page.route.kind == .inbox, !page.isLoginContent else { return }
                MessageWatcher.captureOutline(of: page.webView, source: "tab")
            }
            #endif
            return page
        default:
            return WebPageViewController(environment: environment, url: url, placement: placement)
        }
    }

    // MARK: Message notifications

    /// A tapped message notification: the Messages tab, and the thread when its id is valid.
    func openMessages(thread: String?) {
        let thread = thread.flatMap { InboxThread.isValidID($0) ? $0 : nil }
        guard shell != nil else { pendingMessages = PendingMessages(thread: thread); return }
        // Anything presented (the story viewer, a full-screen page, Safari, the Content filters sheet, an alert) is
        // closed first; otherwise the thread would be pushed out of sight underneath it.
        dismissPresented { [weak self] in
            guard let self else { return }
            if let thread, let url = URL(string: "https://www.instagram.com/direct/t/\(thread)/") {
                self.open(url, from: nil)
            } else {
                self.shell?.select(.messages, popToRoot: true)
            }
        }
    }

    /// Dismisses whatever the shell presents, then runs `completion`. The story viewer closes through Home, which puts the
    /// tray's web view back (dismissing it directly would leave the tray empty).
    private func dismissPresented(then completion: @escaping () -> Void) {
        guard let shell, shell.presentedViewController != nil else { completion(); return }
        let dismissRest = { [weak shell] in
            guard let shell, let presented = shell.presentedViewController else { completion(); return }
            if presented.isBeingDismissed {
                // A dismissal already in flight (e.g. a swipe-down that just ended): continue once it has finished.
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { completion() }
                return
            }
            shell.dismiss(animated: true, completion: completion)
        }
        // Home calls the completion at once when its viewer is not open.
        if let home = shell.homePage {
            home.closeStoryViewer(completion: dismissRest)
        } else {
            dismissRest()
        }
    }

    private func openPendingMessages() {
        guard let pending = pendingMessages else { return }
        pendingMessages = nil
        // The shell is registered while it is being built; give the scene a moment to put it on screen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.openMessages(thread: pending.thread) }
    }

    // MARK: External links

    /// Opens a non-Instagram URL like the native app: tapped web links in Safari View Controller over the current
    /// page, mail and phone links in the system, Instagram's link shim unwrapped; everything else is dropped silently.
    func openExternal(_ url: URL, userInitiated: Bool, from page: WebPageViewController?) {
        switch ExternalLink.decide(url, userInitiated: userInitiated) {
        case .safari(let target):
            guard let shell else { return }
            let presenter = shell.topmostPresenter
            if presenter is SFSafariViewController { return }
            if page?.isLoginContent == true, let host = target.host?.lowercased(), ["facebook.com", "fb.com", "meta.com"].contains(where: { host == $0 || host.hasSuffix("." + $0) }) {
                // A Facebook sign-in in Safari would not sign this app in.
                alert("Log in with your Instagram username and password here. Signing in with Facebook isn’t available in this app.")
                return
            }
            let configuration = SFSafariViewController.Configuration()
            configuration.entersReaderIfAvailable = false
            let safari = SFSafariViewController(url: target, configuration: configuration)
            safari.dismissButtonStyle = .close
            presenter.present(safari, animated: true)
        case .system(let target):
            UIApplication.shared.open(target)
        case .instagram(let target):
            open(target, from: page)
        case .ignore:
            dropped("external", url: url, from: page)
        }
    }

    // MARK: Session

    /// A page reported `ready`; a ready signed-in kind is evidence of a session (legal/about/lite pages never are).
    func page(_ page: WebPageViewController, didBecomeReady kind: RouteKind) {
        guard let environment, SessionEvidence.signsIn(ready: kind, route: page.route), !page.isLoginContent else { return }
        environment.account.markSignedIn()
    }

    private func observeSession() {
        sessionObservation = environment?.account.$session.sink { [weak self] session in
            // Use the emitted value: @Published fires before the store's property changes.
            guard let self else { return }
            let previous = self.lastSession
            self.lastSession = session
            // Not from inside the bridge callback that produced the evidence: that page may be rebuilt.
            if previous == .signedOut, session == .signedIn {
                DispatchQueue.main.async { [weak self] in self?.rebuildTabsAfterSignIn() }
            } else if previous == .signedIn, session == .signedOut {
                DispatchQueue.main.async { [weak self] in self?.rebuildTabsAfterSignOut() }
            }
        }
    }

    /// A known session was seen signed out (Instagram's logout from a pushed Settings page, which pushes the login
    /// page there): tabs with pushed pages or stale signed-in roots get fresh root pages, which load their login
    /// content. Held while the visible page is a pushed password-reset or challenge page (`holdsSignOutRebuild`). The
    /// app's own Sign out already rebuilt every tab (`resetTabs`), so its fresh, not-yet-ready roots are kept.
    private func rebuildTabsAfterSignOut() {
        guard let shell, let environment, environment.account.session == .signedOut else { return }
        let visible = shell.selectedNavigation.viewControllers
        if let top = visible.last as? WebPageViewController,
           SessionEvidence.holdsSignOutRebuild(topPath: top.url?.path ?? "", pushed: visible.count > 1) { return }
        for (tab, navigation) in shell.navigations {
            guard let root = navigation.viewControllers.first as? WebPageViewController,
                  SessionEvidence.rebuildsAfterSignOut(stackDepth: navigation.viewControllers.count, rootReady: root.isReady,
                                                       rootIsLoginContent: root.isLoginContent) else { continue }
            navigation.setViewControllers([makePage(tab.rootURL(account: environment.account), placement: .tabRoot(tab), environment: environment)], animated: false)
        }
    }

    /// Replaces the roots of tabs still showing a login page (or another tab's page) with their own root pages.
    /// Tabs already showing their own content keep their stacks, so a stray signed-out signal costs nothing.
    private func rebuildTabsAfterSignIn() {
        guard let shell, let environment else { return }
        for (tab, navigation) in shell.navigations {
            guard let root = navigation.viewControllers.first as? WebPageViewController else { continue }
            let homeIsPlain = tab == .home && !(root is HomePageViewController)
            guard homeIsPlain || SessionEvidence.rebuildsAfterSignIn(root: root.route, isLoginContent: root.isLoginContent, tabKind: Self.rootKind(of: tab)) else { continue }
            navigation.setViewControllers([makePage(tab.rootURL(account: environment.account), placement: .tabRoot(tab), environment: environment)], animated: false)
        }
    }

    private static func rootKind(of tab: TabItem) -> RouteKind {
        switch tab {
        case .home: return .home
        case .search: return .search
        case .messages: return .inbox
        case .profile: return .profile
        }
    }

    // MARK: Content filters

    /// Shows the Content filters sheet.
    func presentSettings() {
        guard let environment, let shell else { return }
        let presenter = shell.topmostPresenter
        if presenter is UIHostingController<ContentFilterSettingsView> { return }
        weak var sheet: UIViewController?
        let actions = ContentFilterSettingsView.Actions(
            reload: { [weak shell] in sheet?.dismiss(animated: true); shell?.reloadHome() },
            importFile: { [weak self] url in
                do { try environment.importFollowing(from: url) } catch { self?.alert(error.localizedDescription) }
            },
            clearImport: { environment.clearFollowing() },
            signIn: { [weak self] in
                sheet?.dismiss(animated: true)
                if let url = URL(string: "https://www.instagram.com/accounts/login/") {
                    self?.shell?.select(.home, popToRoot: true)
                    self?.open(url, from: nil)
                }
            },
            signOut: { [weak shell] in
                sheet?.dismiss(animated: true)
                environment.signOut { shell?.resetTabs() }
            },
            dismiss: { sheet?.dismiss(animated: true) })
        let controller = UIHostingController(rootView: ContentFilterSettingsView(status: environment.filterStatus, following: environment.following, messages: environment.messages, actions: actions))
        sheet = controller
        presenter.present(controller, animated: true)
    }

    /// Blocked destinations are dropped silently, like the native app (which never shows Reels or app redirects).
    func report(_ decision: NavigationDecision, url: URL? = nil, from page: WebPageViewController? = nil) {
        switch decision {
        case .allow: return
        case .blockReels: dropped("reels", url: url, from: page)
        case .blockExternal, .blockUnknown: dropped("external", url: url, from: page)
        }
    }

    /// DEBUG only: an enumerated reason in the event log (never the URL), and on Home and post pages a `nav-blocked`
    /// outline capture with the link's shape (RouteShape: no ids, handles or query values) and the decision kind.
    private func dropped(_ reason: String, url: URL? = nil, from page: WebPageViewController? = nil) {
        #if DEBUG
        Diagnostics.record("navigation-dropped", labels: ["reason": reason])
        page?.debugNavigationDropped(url: url, decision: reason == "reels" ? "router-reels" : "router-external")
        #endif
    }

    func alert(_ message: String) {
        guard let shell else { return }
        let controller = UIAlertController(title: "Instagram", message: message, preferredStyle: .alert)
        controller.addAction(UIAlertAction(title: "OK", style: .default))
        shell.topmostPresenter.present(controller, animated: true)
    }
}
