import UIKit

/// A tab's navigation stack. The system bar stays hidden (pages draw native headers). Back is the interactive pop:
/// from the screen edge, and on iOS 26 a right swipe anywhere on a pushed page (the full-width content swipe), like the
/// native app. Neither runs on a tab root (Home's root keeps the Stories tray's swipe). A pan that starts on a
/// horizontal scroller (a carousel, profile highlights) that is not at its first item stays with the scroller.
/// Pages that are full-height (message threads) hide the shell's tab bar while they are in the stack, and the bar
/// leaves and returns with the page that slides, like `hidesBottomBarWhenPushed`.
final class PageNavigationController: UINavigationController, UIGestureRecognizerDelegate, UINavigationControllerDelegate {
    let tabItem: TabItem
    private var tabBarHidden = false
    /// The tab bar as it looked when it was hidden, carried in by the page it returns with.
    private var tabBarSnapshot: UIView?

    init(tab: TabItem, root: UIViewController) {
        self.tabItem = tab
        super.init(rootViewController: root)
        setNavigationBarHidden(true, animated: false)
        delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
        if #available(iOS 26.0, *), let contentPop = interactiveContentPopGestureRecognizer {
            contentPop.isEnabled = true
            contentPop.delegate = self
        }
    }

    private var contentPopGesture: UIGestureRecognizer? {
        if #available(iOS 26.0, *) { return interactiveContentPopGestureRecognizer }
        return nil
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // The tab bar is shared by every tab; this stack decides it while it is the visible one.
        setTabBar(hidden: hidesTabBar(through: topViewController))
    }

    override var childForStatusBarStyle: UIViewController? { topViewController }
    override var childForStatusBarHidden: UIViewController? { topViewController }

    override func pushViewController(_ viewController: UIViewController, animated: Bool) {
        // Pages shown while the tab bar is hidden lay out without its space from their first frame.
        if Self.hidesTabBar(viewController) || hidesTabBar(through: topViewController) {
            viewController.additionalSafeAreaInsets.bottom = -additionalSafeAreaInsets.bottom
        }
        super.pushViewController(viewController, animated: animated)
    }

    /// Replaces the top page with `viewController` (a thread opened from the new-message composer), animated like a push.
    func replaceTop(with viewController: UIViewController) {
        guard transitionCoordinator == nil else { return }
        let stack = Array(viewControllers.dropLast())
        if Self.hidesTabBar(viewController) || stack.contains(where: Self.hidesTabBar) {
            viewController.additionalSafeAreaInsets.bottom = -additionalSafeAreaInsets.bottom
        }
        setViewControllers(stack + [viewController], animated: true)
    }

    // A pop requested while a transition runs (a tab re-tap or the back chevron during a push or a back swipe) is
    // dropped: two transitions in flight on one stack corrupt it.
    @discardableResult
    override func popViewController(animated: Bool) -> UIViewController? {
        guard transitionCoordinator == nil else { return nil }
        return super.popViewController(animated: animated)
    }

    @discardableResult
    override func popToRootViewController(animated: Bool) -> [UIViewController]? {
        guard transitionCoordinator == nil else { return nil }
        return super.popToRootViewController(animated: animated)
    }

    // MARK: Gestures

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard viewControllers.count > 1, transitionCoordinator == nil else { return false }
        let begins = popGestureShouldBegin(gestureRecognizer)
        // A back swipe on a page with an in-place web panel open (a thread's Details) closes the panel, not the page.
        if begins, let page = topViewController as? WebPageViewController, page.isPanelOpen {
            page.closePanel()
            return false
        }
        return begins
    }

    private func popGestureShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let contentPop = contentPopGesture, gestureRecognizer === contentPop else { return true }
        // The content swipe is a rightward, mostly horizontal pan that does not start on a scroller that can still
        // scroll back towards its start.
        if let pan = gestureRecognizer as? UIPanGestureRecognizer {
            let velocity = pan.velocity(in: view)
            guard velocity.x > 0, velocity.x > abs(velocity.y) else { return false }
        }
        let point = gestureRecognizer.location(in: view)
        guard let hit = view.hitTest(point, with: nil) else { return true }
        var candidate: UIView? = hit
        while let current = candidate, current !== view {
            if let scrollView = current as? UIScrollView, Self.canScrollBack(scrollView) { return false }
            candidate = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        // At its first item a horizontal scroller waits for the content swipe, so a right swipe there goes back (it
        // bounces otherwise); further in, the swipe never began (above) and the scroller keeps the pan.
        guard let contentPop = contentPopGesture, gestureRecognizer === contentPop,
              let scrollView = other.view as? UIScrollView, other === scrollView.panGestureRecognizer else { return false }
        return Self.scrollsHorizontally(scrollView) && !Self.canScrollBack(scrollView)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        // A back swipe never runs together with the page's own pans.
        false
    }

    private static func scrollsHorizontally(_ scrollView: UIScrollView) -> Bool {
        let inset = scrollView.adjustedContentInset
        return scrollView.isScrollEnabled && scrollView.contentSize.width + inset.left + inset.right > scrollView.bounds.width + 1
    }

    /// Whether a horizontal scroller is past its first position (a right swipe would scroll it back).
    private static func canScrollBack(_ scrollView: UIScrollView) -> Bool {
        scrollsHorizontally(scrollView) && scrollView.contentOffset.x > -scrollView.adjustedContentInset.left + 1
    }

    // MARK: Tab bar visibility

    static func hidesTabBar(_ controller: UIViewController) -> Bool {
        guard let page = controller as? WebPageViewController, page.placement == .pushed else { return false }
        return page.route.hidesTabBar
    }

    private func hidesTabBar(through controller: UIViewController?) -> Bool {
        guard let controller, let index = viewControllers.firstIndex(of: controller) else { return false }
        return viewControllers[...index].contains(where: Self.hidesTabBar)
    }

    /// The shell's tab bar (drawn by the root container above every tab).
    private var tabBar: InstagramTabBar? { (parent as? RootTabBarController)?.tabBar }

    /// Signed out, the shell hides the tab bar whatever the stack shows (RootTabBarController).
    private var shellSuppressesTabBar: Bool { (parent as? RootTabBarController)?.tabBarSuppressed == true }

    /// Applies this stack's tab bar state again (the shell's signed-out state changed).
    func updateTabBarVisibility() { setTabBar(hidden: hidesTabBar(through: topViewController)) }

    private func setTabBar(hidden: Bool) {
        tabBarHidden = hidden
        guard let bar = tabBar else { return }
        let gone = hidden || shellSuppressesTabBar
        bar.alpha = gone ? 0 : 1
        bar.isUserInteractionEnabled = !gone
        bar.accessibilityElementsHidden = gone
    }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        let hide = hidesTabBar(through: viewController)
        guard hide != tabBarHidden, let bar = tabBar else { return }
        guard !shellSuppressesTabBar else { setTabBar(hidden: hide); return }
        guard animated, let coordinator = transitionCoordinator,
              let from = coordinator.viewController(forKey: .from), let to = coordinator.viewController(forKey: .to) else {
            setTabBar(hidden: hide)
            return
        }
        // The bar travels inside the page that slides: out with the page being covered (push), back in with the page
        // being uncovered (pop). The real bar switches when the transition completes, or stays if a swipe is cancelled.
        let carrier = hide ? from : to
        let snapshot = hide ? bar.snapshotView(afterScreenUpdates: false) : tabBarSnapshot
        if hide { tabBarSnapshot = snapshot }
        if let snapshot {
            snapshot.frame = bar.frame
            carrier.view.addSubview(snapshot)
        }
        if hide { setTabBar(hidden: true) }
        coordinator.animate(alongsideTransition: { _ in
            if snapshot == nil, !hide { bar.alpha = 1 }
        }, completion: { [weak self] context in
            snapshot?.removeFromSuperview()
            guard let self else { return }
            self.setTabBar(hidden: context.isCancelled ? !hide : hide)
        })
    }
}
