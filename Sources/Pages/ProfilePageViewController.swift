import UIKit

/// The Profile tab root (own profile). Replaces the generic page header with Instagram's own-profile
/// header (`ProfileHeaderView`): username with the account-switcher chevron and the menu, which opens
/// a native half-height sheet (`ProfileMenuSheet`: Settings and activity, Content filters, Sign out).
/// The header hides over login content like other tab roots. The profile itself is skinned in the
/// page by kind (NativeSkin.css `Profile`), so pushed profiles look the same.
///
/// The own profile's URL needs the signed-in username, which the bridge reports (`avatar`). While it
/// is unknown the tab waits `usernameWait` seconds, then loads the signed-in Edit profile page
/// (`settingsURL`) behind the skeleton to learn it (the page's web tab bar feeds the bridge's own
/// detection; `usernameProbe` reads the page as well) and then loads the profile. If that also
/// fails, the page's 20 s timeout shows the failure state ("Couldn't load profile"); its Retry and a
/// tab re-tap start over (`reloadWithoutURL()` with no page yet, else the fallback page reloads).
/// Whenever the username changes (account switch), the tab loads the new account's profile.
@MainActor
final class ProfilePageViewController: WebPageViewController {
    /// m-web's settings entry, and the fallback page for learning the username. `/accounts/settings/`
    /// also exists signed in (it redirects to login when signed out) but its contents are unverified,
    /// so the known Edit profile page is used.
    static let settingsURL = URL(string: "https://www.instagram.com/accounts/edit/")
    /// How long the tab waits for the bridge to report the username before loading `settingsURL`.
    static let usernameWait: TimeInterval = 8
    private let profileHeader = ProfileHeaderView()

    /// Username discovery: `waiting` for the bridge (no document loaded), or showing the `fallback` page.
    private enum Discovery { case idle, waiting, fallback }
    private var discovery = Discovery.idle
    private var discoveryTimer: Timer?
    /// Bumped whenever discovery ends or restarts, so a probe in flight is ignored.
    private var probeGeneration = 0
    /// The profile to load when the page is shown again (the username changed while it was unloaded).
    private var pendingProfile: URL?

    private var isOwnProfileRoot: Bool { placement == .tabRoot(.profile) }

    override func viewDidLoad() {
        super.viewDidLoad()
        guard isOwnProfileRoot else { return }
        // Use the emitted value: @Published fires in willSet, before the store's property changes.
        environment.account.$username.sink { [weak self] name in self?.usernameChanged(name) }.store(in: &cancellables)
        if url == nil { waitForUsername() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if let profile = pendingProfile {
            pendingProfile = nil
            loadProfile(profile)
        }
    }

    override func installHeader() {
        guard isOwnProfileRoot else { super.installHeader(); return }
        profileHeader.onSwitchAccount = { [weak self] in self?.switchAccount() }
        profileHeader.onMenu = { [weak self] in self?.showMenu() }
        view.addSubview(profileHeader)
        updateTitle()
    }

    override var headerHeight: CGFloat {
        guard isOwnProfileRoot else { return super.headerHeight }
        return isLoginContent ? 0 : ProfileHeaderView.height
    }

    /// The fallback page waits behind the profile skeleton, not a list skeleton.
    override var skeletonLayout: SkeletonLayout? { discovery == .idle ? super.skeletonLayout : .profile }

    /// The fallback page stands in for the profile, so its failure reads as the profile's.
    override var failureTitle: String { discovery == .idle ? super.failureTitle : LoadFailureView.title(for: .profile) }

    override func layoutPage() {
        super.layoutPage()
        guard profileHeader.superview != nil else { return }
        profileHeader.frame = CGRect(x: 0, y: view.safeAreaInsets.top, width: view.bounds.width, height: ProfileHeaderView.height)
        profileHeader.isHidden = headerHeight == 0
        view.bringSubviewToFront(profileHeader)
    }

    override func applyTheme() {
        super.applyTheme()
        profileHeader.apply(background: environment.theme.background)
    }

    override func updateTitle() {
        super.updateTitle()
        setHeaderName(ownUsername: environment.account.username)
    }

    private func setHeaderName(ownUsername: String?) {
        profileHeader.username = route.kind == .profile && !route.identity.isEmpty ? route.identity : (ownUsername ?? "")
    }

    // MARK: Own username and profile

    /// A new username (first report, account switch): load its profile unless the page already shows it.
    private func usernameChanged(_ name: String?) {
        guard let name, let profile = AccountStore.profileURL(for: name) else { return }
        setHeaderName(ownUsername: name)
        guard !(url != nil && route.kind == .profile && route.identity == name.lowercased()) else { endDiscovery(); return }
        if isHibernating { pendingProfile = profile; endDiscovery(); return }
        loadProfile(profile)
    }

    private func loadProfile(_ profile: URL) {
        endDiscovery()
        load(profile)
        setHeaderName(ownUsername: route.identity)
    }

    private func waitForUsername() {
        discovery = .waiting
        probeGeneration += 1
        discoveryTimer?.invalidate()
        discoveryTimer = Timer.scheduledTimer(withTimeInterval: Self.usernameWait, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.usernameWaitEnded() }
        }
    }

    private func usernameWaitEnded() {
        // A document was loaded meanwhile (the profile, or login when signed out).
        guard discovery == .waiting, url == nil else { if discovery == .waiting { endDiscovery() }; return }
        loadFallback()
    }

    private func loadFallback() {
        guard let page = Self.settingsURL else { return }
        discoveryTimer?.invalidate()
        discovery = .fallback
        probeGeneration += 1
        load(page)
    }

    private func endDiscovery() {
        discoveryTimer?.invalidate()
        discoveryTimer = nil
        probeGeneration += 1
        discovery = .idle
    }

    /// Tab re-tap and the failure state's Retry with no page loaded yet: start discovery over (the
    /// profile if the username arrived meanwhile, else the fallback page at once). With the fallback
    /// page loaded, the ordinary `reload()` reloads it and its `ready` probes again.
    override func reloadWithoutURL() {
        guard isOwnProfileRoot else { super.reloadWithoutURL(); return }
        if let profile = environment.account.profileURL { loadProfile(profile) } else { loadFallback() }
    }

    /// The fallback page stays behind the skeleton until the username is known (the profile then
    /// loads and becomes ready) or the page timeout shows the failure state. Login content (signed
    /// out) ends discovery and shows as usual.
    override func markReady() {
        if discovery == .fallback {
            guard isLoginContent else { return }
            endDiscovery()
        }
        super.markReady()
    }

    override func bridge(didReceive message: BridgeMessage) {
        super.bridge(didReceive: message)
        if discovery == .fallback, case .ready(let kind) = message, kind != .login, !isLoginContent {
            probeGeneration += 1 // a reloaded fallback page starts one new probe; an older one stops
            probeUsername(attempt: 0, generation: probeGeneration)
        }
    }

    /// Reads candidate usernames from the fallback page; the first that is a valid handle naming a
    /// profile route is taken as the signed-in username. Retries a few times while the page renders.
    private func probeUsername(attempt: Int, generation: Int) {
        webView.evaluateJavaScript(Self.usernameProbe) { [weak self] result, _ in
            guard let self, self.discovery == .fallback, self.probeGeneration == generation else { return }
            let candidates = (result as? [String]) ?? []
            if let name = candidates.lazy.compactMap(FollowingImport.username).first(where: { Route(path: "/\($0)/").kind == .profile }) {
                self.environment.account.update(username: name)
                // Already the stored name (no emission): load it here.
                if self.discovery == .fallback, let profile = AccountStore.profileURL(for: name) { self.loadProfile(profile) }
                return
            }
            guard attempt < 4 else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
                guard let self, self.discovery == .fallback, self.probeGeneration == generation else { return }
                self.probeUsername(attempt: attempt + 1, generation: generation)
            }
        }
    }

    /// Candidate own usernames on the signed-in Edit profile page, most reliable first: the web tab
    /// bar's profile link (the bridge's own `avatar` source), the form's username field, and the
    /// alt text of the page's profile picture ("<username>'s profile picture").
    private static let usernameProbe = """
    (function(){var out=[];function seg(href){try{var m=new URL(href,location.href).pathname.match(/^\\/([^\\/]+)\\/?$/);return m?m[1]:null;}catch(_){return null;}}
    var bar=document.querySelector('[data-native-hidden="tabbar"]');if(bar){var links=bar.querySelectorAll('a[href]');for(var i=0;i<links.length;i++){if(links[i].querySelector('img')){var s=seg(links[i].getAttribute('href'));if(s)out.push(s);}}}
    var field=document.querySelector('input[name="username"]');if(field&&field.value)out.push(field.value.trim());
    var imgs=(document.querySelector('main')||document.body||document).querySelectorAll('img[alt]');for(var j=0;j<imgs.length;j++){var m=(imgs[j].getAttribute('alt')||'').match(/^(.+?)['\\u2019]s profile picture$/i);if(m)out.push(m[1].trim());}
    return out;})()
    """

    // MARK: Actions

    /// Opens Instagram's own account switcher when the page has one; otherwise does nothing.
    private func switchAccount() {
        webView.evaluateJavaScript("window.__instagramTabs?window.__instagramTabs.switchAccount():false") { result, _ in
            if result as? Bool == true { Haptics.selection() }
        }
    }

    /// The hamburger menu: a native half-height sheet.
    func showMenu() {
        guard presentedViewController == nil else { return }
        let sheet = ProfileMenuSheet(items: [
            ProfileMenuSheet.Item(title: "Settings and activity", symbol: "gearshape") { [weak self] in
                guard let self, let url = Self.settingsURL else { return }
                self.environment.router.open(url, from: self)
            },
            ProfileMenuSheet.Item(title: "Content filters", symbol: "line.3.horizontal.decrease.circle") { [weak self] in
                self?.environment.router.presentSettings()
            },
            ProfileMenuSheet.Item(title: "Sign out", symbol: "rectangle.portrait.and.arrow.right", destructive: true) { [weak self] in
                self?.confirmSignOut()
            },
        ])
        present(sheet, animated: true)
    }

    private func confirmSignOut() {
        let alert = UIAlertController(title: "Sign out of Instagram on this device?", message: "This clears Instagram’s website data stored by this app.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Sign out", style: .destructive) { [weak self] _ in
            guard let environment = self?.environment else { return }
            environment.signOut { [weak environment] in environment?.router.shell?.resetTabs() }
        })
        present(alert, animated: true)
    }
}
