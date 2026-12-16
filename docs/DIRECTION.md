# Instagram No Reels — Program Direction

This document is the single source of truth for the native-shell program. Every agent
working on this repository reads it first and keeps its code consistent with it. If a
decision here turns out to be wrong in practice, change the code *and* this document in
the same commit, with a one-line rationale.

## 1. Goal

Make the app look and feel like Instagram's native iOS app, not like a web page in a
wrapper. Reels, ads and suggested posts stay removed. Instagram's own mobile website keeps
supplying the *content*; the app supplies all *chrome* and *navigation* natively.

Concretely, a user must never see:

- Instagram's HTML bottom navigation or HTML top header.
- Instagram's website splash screen, loading spinners or white/grey flashes.
- Instant page swaps. Moving between pages is a native push/pop with the interactive
  swipe-back gesture, or a native modal presentation.
- Web artifacts: tap highlights, long-press link callouts, text selection on non-text UI,
  rubber-banding into unstyled background, mis-placed safe-area padding.

And must get:

- A native tab bar styled like Instagram's (opaque, hairline top border, Instagram glyphs,
  the user's avatar in the Profile tab).
- A native Home header (Instagram wordmark, notifications heart) that
  scrolls away and returns like the native app.
- Native pull-to-refresh, skeleton (shimmer) loading placeholders, a light haptic on tab
  changes (none on pushes, as in the native app).
- Retained tab state: every tab keeps its page and scroll position while you visit others.

## 2. Non-goals and constraints

- **No reconstruction of Instagram's native client.** We do not call Instagram's private
  API ourselves or render the feed from scraped JSON. FeedFilter.js only *observes*
  responses the page already made. Keep this policy.
- **No credential handling.** Login is Instagram's own page inside a web view, in the
  default persistent `WKWebsiteDataStore`. Never read cookies or passwords.
- **Keep the filter.** Keep the filter and its tests, observe-only. On the Following feed,
  Instagram decides membership: hide only ads, suggestions, Reels and posts past the
  two-day cutoff, and never hide for missing author, follow evidence, metadata or video
  status. Other feeds keep the evidence-based rule. Reels, ads and suggested posts must
  never show.
- iOS 17+, Swift 5, Xcode 27. Bundle id `com.local.following`, target/scheme `Following`,
  display name "Instagram". Do not change these.

**Decision (2026-10-21): the Following feed is not evidence-gated.** Device diagnostics
showed only 1 of 7 Following-feed cards matched a data record, and unmatched video cards
were hidden, so friends' posts went missing. The owner chose completeness over
conservative hiding. Non-Following feeds keep the evidence-based rule.
Since 2026-12-15: the English-only label gate applies only to non-Following feeds; a record that is "suggested" only
because a JSON key above it says so does not hide an author known to be followed (`following === true`); profile and
post pages hide only a Reel signal, an ad (record or label) or an explicit "Suggested" label, and leave an article with
more than three post codes alone; hashtag, location, people and keyword-result pages are content pages (only
`/explore/` and `/explore/search/…` are Search), where a tile hides only for a Reel record or icon.
- Portrait iPhone first. iPad must not crash but is not a design target.
- Dark appearance is the primary design target (matches the shipped icon and splash);
  light must still work because Instagram's page may render light. Dark surfaces are pure
  black (#000) with #262626 separators, native and web alike (2026-12-15; replaces the
  website's #0C1014).

## 3. Architecture

Shell is UIKit. SwiftUI is allowed for leaf views (settings sheet, skeletons, small
overlays) hosted in `UIHostingController` / `UIHostingConfiguration`.

```
Sources/
  App/            AppDelegate/SceneDelegate (UIKit lifecycle), AppEnvironment, AccountStore
  Shell/          RootTabBarController, TabItem, InstagramTabBar (styling, avatar item),
                  SplashView (mirrored by Resources/LaunchScreen.storyboard)
  Navigation/     Router (URL -> Route -> presentation), RouteClassifier, RouteDecision,
                  PageNavigationController, ModalContainerController
  Pages/          WebPageViewController (one per page), HomePageViewController,
                  SearchPageViewController, ProfilePageViewController (+ ProfileHeaderView,
                  ProfileMenuSheet),
                  PageHeaderView, HomeHeaderView, Wordmark*, StoriesTrayHost,
                  StoryViewerController, SkeletonView, LoadFailureView, OfflineBanner,
                  SearchIdleView, HomeDemo (DEBUG fixture harness)
  Web/            WebPageFactory (WKWebView construction, shared config), WebBridge
                  + BridgeMessage (typed messages), UserScripts (loads Resources/*.js|css)
  Filter/         FollowingPolicy.swift (unchanged), FollowingStore, FilterStatus(+Payload),
                  ContentFilterSettingsView
  Notifications/  MessageNotifications (setting, permission), MessageWatcher, InboxProbe (hidden web view),
                  InboxBaseline/InboxThread, BackgroundRefreshScheduler (§3.7)
  Support/        Haptics, Theme (colors, hairline), Glyphs + SVGPath, Diagnostics,
                  Connectivity, KeyboardAccessoryRemoval, DebugLaunchOptions (DEBUG only)
Resources/
  FeedFilter.js   post filtering (observe-only), status messages
  Bridge.js       route/navigate/ready/theme/avatar/story-viewer/tray messages to native
  NativeSkin.css  hides web chrome, native parity styling of web content
  LaunchScreen.storyboard  launch screen, same layout as SplashView
Tests/            node tests (.cjs) for JS; Swift checks compiled with swiftc
```

### 3.1 Tabs

`RootTabBarController` is a custom container view controller (not `UITabBarController`)
that draws `InstagramTabBar` itself. Rationale (Phase 1): since iOS 26 the system tab bar
is a floating Liquid Glass bar that cannot be made opaque with a hairline, and hiding it
changes child safe areas differently across iOS 17–27. Each tab is a
`PageNavigationController` (system navigation bar hidden; pages draw their own native
headers) whose root is a `WebPageViewController` for the tab's route. Every tab's stack is
retained for the session; only the selected one is in the view hierarchy.

Default tabs, in Instagram's native order with the Reels slot removed:

| Tab | Route | Notes |
| --- | --- | --- |
| Home | `/?variant=following` | Native header + stories tray; filtered feed |
| Search | `/explore/` | Account search only; idle "caught up" state rendered natively |
| Messages | `/direct/inbox/` | Paper plane glyph (outline, filled when selected); title is the signed-in username; threads and the composer hide the tab bar; replaces Create (decision below) |
| Profile | `/<own username>/` | Avatar glyph; tapping the selected tab scrolls to top, second tap reloads |

**Create tab decision (Phase 1): replaced by Messages.** Notifications moved to the Home header only (owner's choice, cycle 1). m-web has no URL entry
point for creating a post. Its "New post" control is a button in the web bottom nav that
opens a native file picker from JavaScript; the follow-up steps (`/create/style/`,
`/create/details/`) only work with that in-memory selection. Logged-out probes (Oct 2026):
`/create/select/` resolves to the profile of a user named "create", and `/create/style/`
302-redirects to login. Because the web nav is hidden and no route opens the flow, a
native Create tab could only work by script-clicking a hidden control, which is not
reliable. The Router still classifies `/create/...` as `create` and presents it full screen
if Instagram's own content ever navigates there. Revisit if m-web gains a create route.

Notifications lives in the Home header heart (it pushes on the Home stack and carries the
unread dot). Tapping the selected tab: (1) if its page is scrolled down, scroll to top;
(2) otherwise, if pages are pushed, pop to root; (3) otherwise Home, Messages and
Profile refresh pull-style (`beginProgrammaticRefresh()`, §3.3: the spinner over the current
content, Home also reloads the Stories tray); Search does nothing more. Pops and pushes asked for
while a transition runs are dropped (`PageNavigationController`). The Profile tab needs the
signed-in username (bridge `avatar`, cached between launches): while it is unknown the tab waits
8 s on its skeleton, then loads the signed-in Edit profile page (`/accounts/edit/`) hidden behind
the skeleton to learn it (the page's web tab bar, the form's `username` field or the profile
picture's alt text), then loads the profile; if that fails, the 20 s timeout shows "Couldn't load
profile" and Retry or a re-tap starts over (`reloadWithoutURL()`). A signed-out session shows the
login page. When the username changes (account switch) the tab loads the new account's profile.
The own-profile header has the username with the account-switcher chevron and the menu, which
opens a native half-height sheet (`ProfileMenuSheet`: Settings and activity, Content filters, Sign
out with confirmation); the "+" (New post) button is gone.

Launch: `Resources/LaunchScreen.storyboard` (`UILaunchStoryboardName`) draws the same layout as
`SplashView` (black, logo 100 pt centred, branding 76×38 pt 24 pt above the bottom safe area), so
the splash takes over without a jump; change them together. The splash ends when Home's feed and
tray are ready, when the selected tab's root page (any page but the Home feed itself, e.g. the login
page that replaced it) is ready, when the user shows another tab, or after 3 s, whichever is first.
Tab buttons do not dim while pressed.

### 3.2 Pages

`WebPageViewController` owns exactly one `WKWebView`, a native header appropriate to its
`PageKind`, a skeleton overlay shown until the page reports `ready`, a `UIRefreshControl`
where the kind supports refresh, and status handling from the bridge.

`PageKind` (derive from URL path in `Router`; keep the table in one place):
`home, search, profile(own), profile(other), post, comments, likes, inbox, thread,
activity, stories, settings, login, create, other`.

Implementation: `RouteKind` + identity in `Sources/Navigation/RouteClassifier.swift`
mirrors `classify` in `Resources/Bridge.js`; both are checked against the single table in
`Tests/route-fixtures.json` (node and Swift checks). Own vs other profile is decided by
comparing the identity with the signed-in username. `blocked` (Reels routes, including
`/<user>/reels/`) is an extra kind that the Router refuses silently. Keyword search results
(`/explore/search/keyword/`), Discover people (`/explore/people/`), hashtag and location pages
are `other` (pushed), not the Search tab. Native titles come from one table,
`Route.title(query:webTitle:ownUsername:)`, fixture-checked like the kinds. A page whose content is
Instagram's login (password form or the logged-out landing) is treated as `login`: root
pages hide their native header over it; pushed pages keep the back chevron.

Headers: non-Home pages place the web view below the native header (no CSS reservation
needed); only Home overlays its header on the web view, because it collapses with scroll.

Link interception rule: a navigation inside a page that changes `PageKind`, or targets a
different post/profile than the current page, is cancelled in the web view and performed
natively: **push** for content pages (post, profile, comments, likes, activity, settings,
other), **go to the Messages tab** for inbox (tab switch to its root) and thread and other
`/direct/` pages (push on the Messages stack, switching to it first), **present full-screen** for `stories` and `create`, **replace
root** for `login` from a tab root, from no page or once the session is known signed out; from a pushed page
while the session is not known signed out, `login` pushes (Settings → "Forgot password?" keeps its Back chevron;
`Presentation.resolved(fromPushedPage:signedOut:)`). A push is dropped while the target stack is in a transition and
when the page on top is already that page (same route; for `other` also the same query; `StackStep`). A thread opened
from the new-message composer (`/direct/new/`) replaces the composer in the stack. A message-notification tap first
closes whatever is presented (the story viewer through Home's `closeStoryViewer(completion:)`, §3.3). Same-page interactions (like, follow, open comment composer, expand
caption, variant toggles) stay in the web view. Links are decided in the window's capturing
click phase, before Instagram's own handlers.

Phase 2 decisions (changed with the code; rationale in each line):

- Full-screen pages are presented **over the current page** through `ModalContainerController`
  (`Sources/Navigation/ModalContainerController.swift`): status bar and home indicator hidden,
  a downward swipe that follows the finger dismisses, and Instagram's own close control
  dismisses through its route change. The page underneath never leaves the hierarchy, so it is
  not reloaded. Home's story viewer uses the same container (§3.3), so there is one modal
  mechanism.
- **Story composer** (`/create/...`; `/create/select/` is the website's new-post picker): presented full screen
  like `stories`, but its container ignores the swipe-down dismissal (`Route.dismissesBySwipe`), because dragging,
  drawing and resizing inside the composer are finger gestures; it closes through Instagram's own close control (a
  route change, which the Router turns into a dismissal) or the left-edge swipe. A full-screen page that navigates to
  another full-screen kind (composer -> story viewer) is replaced, not stacked under a second modal, and a modal that
  returns to the page it was presented over (composer -> the same post) only dismisses instead of pushing a copy.
  A new web view loads the composer's URL, so a flow that depends on in-memory state of the originating page cannot
  continue there.
  The website has no story composer (the share sheet has no "Add to story" item; DOM-NOTES "Share sheet"), so the
  `/create/story/` and `/stories/create/` route rows are defensive only; the handling stays because `/create/select/` uses it.
- **External links** (other sites) open in `SFSafariViewController` over the current page, as
  in the native app; Instagram's `l.instagram.com` link shim is unwrapped to its target;
  `mailto:`/`tel:` go to the system; App Store, `instagram://` and other app redirects and
  scripted redirects are dropped silently. Facebook sign-in from the login page shows one
  explanation (it cannot sign this app in).
- **Reels are dropped silently** everywhere (links, the profile Reels tab, history changes);
  the Phase 1 "Reels are disabled" and "External links … disabled" alerts are gone, because
  the native app has no such alerts and they interrupted ordinary taps.
- Message threads and the new-message composer hide the shared tab bar while they are in the
  stack (like `hidesBottomBarWhenPushed`); `RootTabBarController.tabBar` is the one reference.
- Sign-in is evidence-based (`SessionEvidence`): a ready signed-in-only page, the avatar or the
  filtered feed marks the session signed in; only actual sign-in routes (`/accounts/login`,
  `emailsignup`, `signup`, `password/reset`, `onetap`, `logout`, `/challenge`, `/checkpoint`,
  `/consent`, `/oauth`, `/two_factor`) count as login, in Bridge.js, RouteClassifier and
  FeedFilter alike, so Notifications (`/accounts/activity/`) and settings keep their headers.
  The Router never marks the session signed out; pages do, from login content. A page counts as
  signed in after a ready that proves a session, or any non-login ready while the session is known
  signed in; after that, a login status or login ready off a login route (an "Add account" password
  dialog, a login link) is ignored until its next document. When a known signed-in session is seen
  signed out (Instagram's logout from a pushed Settings page), the Router gives every tab with pushed
  pages or a ready signed-in root a fresh root page (`SessionEvidence.rebuildsAfterSignOut`), unless
  the visible page is a pushed password-reset or challenge page (`holdsSignOutRebuild`); the app's own
  Sign out rebuilds every tab itself.
- Composer pages (thread, new message, comments) end the web view at the top of the keyboard and
  lay out again whenever it moves; dragging the conversation down dismisses the keyboard with the
  finger. WebKit's form accessory bar ("‹ › Done", AutoFill) is removed by giving each web view's
  private `WKContentView` a runtime subclass whose `inputAccessoryView`/`inputAccessoryViewController`
  return nil (`KeyboardAccessoryRemoval`, private API, acceptable for this sideloaded app; it does
  nothing if WebKit changes). Page zoom is locked: zoom scales 1, pinch disabled, and a page script
  from `WebPageFactory` rewrites the viewport to `minimum-scale=1, maximum-scale=1, user-scalable=no`
  (WebKit resets the zoom range from each document's viewport), which also stops focus zoom on small
  fields. Vertical scroll indicators are off.
- JavaScript alerts and confirms open from the window's topmost presenter and answer at once (with
  the default) when they cannot be shown or disappear unanswered.
- Web top bars with actions (A2): Bridge.js hides a web top bar whole only when it has nothing besides back and title
  (or on Home, the inbox and the own-profile bar). A bar with up to four actions (New message "Chat", a thread's call
  and info buttons, another profile's "…", a settings "Done") is marked `data-native-top-bar="partial"`: its other
  branches get `data-native-top-bar-hidden` (invisible, layout kept), its actions `data-native-top-bar-action`, and
  NativeSkin.css makes the bar a transparent strip that only the actions take taps in. An ambiguous bar (no back
  control found, or more than four actions) is `data-native-top-bar="kept"` and stays visible. Native draws no
  duplicate buttons for these actions.

Back: interactive pop by a rightward, mostly horizontal swipe anywhere on a pushed page (iOS 26's
full-width content swipe, with `PageNavigationController` as its delegate; 2026-12-15), plus the edge
swipe and a native back chevron in the page header (a second tap within 0.5 s, or during a transition,
is ignored). The full-width swipe never starts on a tab root (so never on Home's tray), during a
transition, or on a horizontal `UIScrollView` scrolled past its start; one at its start waits for the
back swipe to fail. Whether WebKit's internal scroll views are reached for web carousels is a device
check. Web `allowsBackForwardNavigationGestures` is off; history is the navigation stack.

Header: the page header's hairline is hidden at rest and fades in once the page's main scroll view
has scrolled. Tapping the status bar scrolls the visible page to the top (only the visible page's
scroll view has `scrollsToTop`; on Home the tray's scroll views never claim it).

### 3.3 Home specifics

- Header: native `HomeHeaderView` (wordmark on the left, notifications heart on the right; Messages is a tab, so there is no Messenger icon). It collapses on scroll
  down and reappears on scroll up by observing the web view's `scrollView.contentOffset` (clamped to the end of the
  content, so the bottom bounce does not bring it back). It fades out and stops taking taps while an Instagram web
  dialog is open (`dialogStateDidChange(open:)`, from the `dialogOpen` message), and the offline banner hangs from its
  bottom edge (`bannerTop`) as it collapses.
- Stories tray: the Following feed page does not render the tray; today the app overlays a
  separate `storiesWebView` showing the home-variant page's tray with heavy clipping. Keep
  a dedicated stories web view but host it as a proper native component
  (`StoriesTrayHost`) placed under the header and above the feed. The feed page reserves
  room with the existing `[data-instagram-stories-slot]` element. Opening a story presents
  `StoryViewerController` (hosting the tray web view) inside `ModalContainerController`
  (§3.2); the container's downward swipe and the viewer's left-edge swipe call Bridge.js
  `window.__instagramTray.closeViewer()`, which clicks Instagram's Close control (else
  `history.back()`), and the page's `storyViewer` closed message dismisses it; closing
  returns to the tray. Code outside Home (a notification tap) closes it with
  `closeStoryViewer(completion:)`, which also dismisses the container and reattaches the tray web view; if the page
  has not reported the viewer closed 1 s later the tray reloads.
- Pull-to-refresh: native `UIRefreshControl`. Keep the current hold-until-ready behaviour
  (header, tray and posts settle together) but implement it inside the page controller.
  Implemented in `WebPageViewController` for Home, Profile, Notifications and Messages: on
  release, a snapshot of the content below the spinner stays up while the document
  reloads; on `ready` the spinner ends and the snapshot (and the Home header) slide up by
  the held distance together, then the snapshot fades. While pulling, the Home header stays
  put and the spinner shows in the gap below it. The reloading document is never visible
  before `ready`: native sets boot/layout `refreshing` before `reload()`, `NativeSkin.css`
  makes `html[data-native-refreshing] body` transparent (the page colour still paints; a
  25 s failsafe in `Bridge.js` clears it), and native clears it on `ready` (and on every
  cancel path) before the settle starts. The live tray host is hidden (alpha 0) while the
  snapshot shows the previous tray, and returns at settle. Instagram's own stories row in
  the feed document (`data-native-stories-row`) is hidden whenever the native tray is active
  (`html[data-native-stories="tray"]`), so there is never a second row (Phase 2: the native app does this; the
  Phase 1 header sliding down under the spinner did not match).
- Programmatic refresh: `beginProgrammaticRefresh()` (tab re-tap, the foreground refresh after 30+ minutes away)
  shows the spinner, scrolls to the pulled position over 0.25 s and runs the same path as a released pull
  (`performRefresh()` → `refreshWillBegin(hold:)`, where Home reloads the tray). An unloaded page wakes instead; a page
  that is not ready, has failed, is off screen or has no refresh control falls back to `reload()` (skeleton).
  `reloadWhenNextVisible()` refreshes this way when the page has content. Home's foreground refresh runs in place only
  when Home is on screen with nothing presented; otherwise Home reloads when next visible, and that reload waits
  (re-checked every 0.5 s) while the story viewer or anything else is presented over Home. A pull during the settle
  animation ends its stray spinner; every cancel path ends the spinner. A refresh that fails before the new document
  commits keeps the previous page readable with no failure view. While refreshing, the snapshot, the skeleton and the
  unloaded-page placeholder swallow taps, and NativeSkin.css makes the reloading `body` ignore them.
- Scroll restore: after an unload, Home records its scroll position and, once the woken feed is ready, scrolls further
  towards it each time the content grows, stopping at the target, after 8 s, on a touch, or on any refresh or reload.
- Tray placement: `StoriesTrayHost` is a subview of the feed web view's `scrollView` at the
  document position FeedFilter reports for the slot (`storiesSlot`), so it scrolls with
  the posts without per-frame bridge messages. The tray web view keeps a full viewport and
  the host clips it to the measured tray height. The slot's height follows the
  `--native-stories-height` CSS variable set from native.
- Wordmark: the Home header draws Instagram's own wordmark vector, captured from
  `svg[aria-label="Instagram"]` by the tray web view and cached; a text fallback shows
  until the first capture.
- Caught-up card: style the injected card to match native (gradient ring check mark,
  "You're all caught up", secondary text, blue "View older posts") in the `/* === Home === */`
  block of `NativeSkin.css`, which also skins approved Following-feed post cards.

### 3.4 Bridge protocol (`Bridge.js` <-> `WebBridge.swift`)

One message handler name per direction, `instagram` (page -> native). Every message is
`{type, ...}`. Native only accepts messages from the main frame at `https://instagram.com`
or `https://www.instagram.com`. Keep the Swift decoding strict (ignore unknown fields,
drop malformed messages).

| type | payload | when |
| --- | --- | --- |
| `route` | `{path, search, title}` | on load and on every pushState/replaceState/popstate; `title` is the hidden web header's heading (or document title), used for thread/settings titles |
| `navigate` | `{url}` | a link/history change that the Router must perform natively |
| `ready` | `{kind}` | first meaningful content of this PageKind is painted (remove skeleton); `kind` is `login` whenever the content is Instagram's login, whatever the route |
| `status` | existing FeedFilter payload | filter counts and state (unchanged, minus `backgroundRGB`, which moved to `theme`) |
| `theme` | `{backgroundRGB}` | page background to match native surfaces (only the visible page's is applied) |
| `avatar` | `{url, username}` | own profile avatar for the Profile tab icon (CDN URLs only) |
| `storyViewer` | `{open}` | story viewer opened/closed (stories web view only) |
| `storiesTray` | `{height, items}` | tray measured (stories web view only) |
| `storiesSlot` | `{top}` | document position of FeedFilter's stories spacer (Following feed) |
| `searchIdle` | `{idle, top}` | Search is idle (no focus/query); native shows the caught-up state below `top` |
| `searchFocus` | `{}` | the Search field gained focus (DEBUG outline trigger only; native ignores it otherwise) |
| `wordmark` | `{viewBox, paths}` | Instagram wordmark vector captured for the native Home header (stories web view only) |
| `openControls` | `{}` | user chose the filter settings entry |
| `dialogOpen` | `{}` | an Instagram `[role="dialog"]` opened (Home and post pages, <= 1 per 2 s); release builds too since 2026-12-15: the page then polls `__instagram.dialogState()` every 0.5 s until none is left, and Home hides its header only while a covering dialog is open |
| `headerActions` | `{actions:[{id, kind, disabled}]}` | the page's header controls native draws as trailing header buttons (pushed pages, not the inbox): `kind` is one of `info`, `audioCall`, `videoCall`, `more`, `chat`, `next`, `done`, `save`; `id` is Bridge.js's own `h<n>`; <= 4; posted when the list changes. A tap runs `window.__instagram.headerAction(id)`, which clicks the web control (DOM-NOTES "Header actions") |
| `panel` | `{open, title}` | thread pages: Instagram's in-place panel (Details) opened or closed; `title` is one of `details`, `nicknames`, `themes`, `members` or null. Native titles its header with it, hides its actions, and its back chevron / back swipe run `window.__instagram.closePanel()` (Instagram's own back control) instead of popping |
| `inboxState` | `{threads:[{id, unread, name}]}` | inbox page only: thread rows changed (at most once per second, only when the state differs from the last post; <= 50 threads, `name` <= 80 chars); feeds message notifications (§3.7) |

Native buffers up to 64 messages per web view (oldest dropped) that arrive before a receiver registers and
delivers them in order on the next main-queue turn (2026-12-15: early `ready` messages were lost on cold launch).
Each page remembers the last `theme` colour it reported and applies it again when it reappears.

Removed (Phase 1): `scroll {y, dy}`. Native observes the web view's
`scrollView.contentOffset` directly (§3.3), which is synchronous and frame-exact, so a
bridge scroll stream would only add latency and message traffic.

Native -> page uses `window.__instagram.policy(json)`, `window.__instagram.refresh()` and
`window.__instagram.layout({headerHeight, storiesHeight, hideChrome, refreshing})` (CSS variables,
whether web chrome is hidden, and whether the reloading document is held invisible for a
refresh), all exposed from `Bridge.js`. Per-web-view values that must
exist at document start (role `page`/`tray`, header height, stories slot and height, `refreshing`, policy) are in
`window.__instagramBoot`. Phase 2 adds `window.__instagramTray.closeViewer()` (tray web view)
and `window.__instagramTabs` (`switchAccount`, `unread`, `cancelSearch`, `hasSearchField`) for
the Home story viewer and the Search, Notifications and Profile tabs; no new message types.
The ad-hoc `following-policy-change` event and the
`followingXxx` handler names are gone.

### 3.5 Web content skin (`NativeSkin.css`)

Injected at document start in every page web view. Responsibilities:

- Hide Instagram's HTML header, bottom nav, splash (`#splash-screen`), cookie/app banners
  ("Open in app", "Use the app"), and the Following/For-you variant switcher when the native
  header provides it.
- `-webkit-tap-highlight-color: transparent`, `-webkit-touch-callout: none`,
  `user-select: none` except in inputs/textareas/contenteditable and the text of thread messages, comment pages
  and post-page comment lists, which can be selected and copied. Text fields use `font-size: max(16px, 1em)` outside
  sign-in pages. Search results, notification and inbox rows get a pressed background; profile and follow buttons
  dim to 0.6 while pressed.
- Background colours identical to native surfaces: the page's colour is sampled and sent
  through `theme`, and native surfaces and the window style follow it. In dark mode, outside sign-in pages, the skin
  sets Instagram's own background variables (`--ig-primary/secondary/elevated-background`) to black and its grey
  button, separator and stroke variables to 38,38,38, and paints `html`/`body` black (variable names assumed;
  DOM-NOTES "Dark palette"), so the sample normally reports 0,0,0. Sampling runs at `ready` and on the first DOM change
  after a route change, each followed by re-samples at 0.3, 1 and 2.5 s, skipping nodes inside `main`, `article` and
  approved cards (login content excepted); ordinary DOM changes no longer re-sample (2026-12-15). The page's own colour
  scheme (`prefers-color-scheme`) is never derived from that sample: every web view's
  `overrideUserInterfaceStyle` is the app appearance the scene reports (Dark via Info.plist),
  because inheriting the window style made one light sample keep Instagram light (Phase 2
  integration).
- Native-parity spacing/sizes for post cards where cheap and robust. Prefer attribute and
  structural selectors over Instagram's hashed class names, which change.
- Reserve top space equal to the native header height via a CSS variable the native side
  sets (`--native-header-height`), rather than `contentInset`, so the web layout is stable.
  Only Home needs it (§3.2 Headers); other pages set it to 0. Instagram's own reservation for
  its fixed top bar (padding-top on the element after it) is collapsed when the bar is hidden.
- Web chrome is found structurally by `Bridge.js` and marked `data-native-hidden`; the CSS
  hides marked nodes. Every selector and its fallback is in `docs/DOM-NOTES.md`.

### 3.6 Loading and readiness

Each kind has a skeleton (feed cards, profile header+grid, search bar+list, inbox rows).
Show it immediately, hide with a short cross-fade on `ready`, and never let the web view
show its own spinner during that time. The skeleton swallows taps. The 20 s load timeout pauses
while the app is in the background and gets its full 20 s again on return if the page is still not
ready. Timeouts and failures: after 20 s, or when the load
fails, show a native failure view worded like Instagram's ("Couldn't refresh feed" on Home,
"Couldn't load profile" / "Couldn't load …" elsewhere, saying when the device is offline) with
a blue **Retry** button (Phase 2: replaces "Couldn't load, tap to retry"). A pull-to-refresh that
fails before the new document commits keeps the previous page instead (§3.3). While offline a
"No internet connection" banner slides in under the header (at `bannerTop`; pages without a header,
such as Search, move their content down under it), and failed or waiting pages retry
by themselves on reconnect. Web content process termination unloads an off-screen page behind its
snapshot (it reloads with its scroll position when shown) and reloads a visible page at once,
scrolling back to where the reader was. Only the top four pages of a stack keep their documents; deeper pages, and pages
off screen at a memory warning, unload behind a snapshot and reload when shown.

Time to content (2026-12-16, measured with the DEBUG page timing, `Tools/page-timing.sh`):
- Readiness waits only for the page kind's own content. The inbox and threads have no `<main>`, so they now have rules
  of their own (thread rows on screen; the composer on screen with no loader in the first viewport), not the 4 s fallback.
  Search no longer waits for `document.readyState === 'complete'`. A hidden document (a pre-loaded tab root) runs its
  readiness and chrome scans on 50 ms timers, because it gets no animation frames.
- The Following feed whose first page holds only hidden cards (Reels, ads) nudges Instagram's own pagination with a scroll
  event while its loader is on screen (FeedFilter, at most 8 times); Home no longer waits for its 8 s fallback then.
- Once launch has settled (Home or the launch tab ready), the other tab roots load out of sight one after another
  (Search, Messages, Profile, 1.5 s apart; signed in only), and the web view factory keeps one spare page web view whose
  web content process is already running (an empty document on Instagram's origin from a string: no scripts, no network).
  The next page that is not Home takes it and skips WebKit's process launch (about 0.6 s). Pre-loading opens no thread,
  story or notifications page; memory is what the visited tabs would hold anyway, brought forward, plus the spare.
  `SHELL_NO_PRELOAD=1` (DEBUG) turns both off for comparisons.

### 3.7 Message notifications

Local notifications for new direct messages. There is no backend, no Instagram API and a `WKWebView`
cannot receive web push, so the app polls the page itself from iOS background app refresh. It is
**off by default** (Content filters sheet, "Message notifications").

Mechanism (`Sources/Notifications/`):

- **Detection** (`Bridge.js`, Tabs region): on an `inbox` route, once the document is complete, Bridge.js reads the
  thread rows (`a[href*="/direct/t/"]`) and posts `inboxState` (§3.4). Unread is a structural signal (label, blue dot or
  bold preview; the order and fallbacks are in `DOM-NOTES.md`). It has its own `MutationObserver` (plus `load`) and a
  one-second throttle because a hidden web view may not run `requestAnimationFrame`. Signed-in inbox markup has never been
  observed, so DEBUG builds write an `inbox-ready` page outline (structure only) from the Messages tab's `onReady`
  and from every watcher run, to correct the selectors from a device. The outline masks labels and records no font
  weights or colours, so it shows the row structure but not which unread signal matched; the `inbox-check` event's
  `unread` count is the check for that.
- **`InboxProbe`**: a hidden, far-offscreen web view built by `WebPageFactory` (default data store, so it is signed
  in) loads `/direct/inbox/`, waits for `inboxState` (1.5 s settle after the first, 20 s timeout), and is torn down
  (scripts, message handler, delegate, view) on every outcome. Navigation is limited to the inbox; Instagram's login
  means signed out. It loads only the page a user would open; it makes no other requests and never reads cookies.
  When the app has a window it is added to it (offscreen); in a background launch without a scene it stays
  unattached. No window is created for it: without a scene there is nothing to host one, and while the app is in the
  background WebKit treats the view as hidden either way. Whether WebKit keeps the inbox's web content process
  running long enough in a background refresh is **unverified** (it may be suspended once the main load finishes,
  so the probe times out and nothing is announced); the DEBUG `inbox-check` event records `timed-out` and `scene`
  (0/1) to tell this apart on a device.
- **`MessageWatcher`**: compares the unread threads with the stored baseline (`InboxBaseline`, UserDefaults:
  thread id, unread flag, display name) and posts one `UNNotificationRequest` per thread that was read or unknown
  before and is unread now ("New message from <name>", or "New message"; the thread id in `userInfo`). The first run
  without a baseline only records it, as does turning the feature on. It never notifies while the app is active; the
  Messages tab's own `inboxState` (while the inbox is on screen, and its last state again whenever it comes on
  screen) refreshes the baseline, so seen threads are not announced again, and a thread page on screen marks that
  thread read in the baseline, so a reply after reading it in the app is announced. A run stores and posts nothing if
  the feature was turned off or the session signed out while it ran.
- **`BackgroundRefreshScheduler`**: `BGAppRefreshTask` `com.local.following.inbox-refresh`
  (`BGTaskSchedulerPermittedIdentifiers`, `UIBackgroundModes` `fetch`), registered at launch, `earliestBeginDate`
  15 minutes ahead, rescheduled at the start of every run (so a failed or expired run still has a successor) and when
  the app enters the background, only while the feature is on, a username is cached and the session is not signed
  out. The expiration handler cancels the check (the probe finishes `cancelled` and tears down). Home is pre-warmed
  when the scene connects, not in `didFinishLaunching` (where a scene-based app is always `.background`, so a
  background launch cannot be told apart): a background launch without a scene loads only the inbox. iOS may still
  connect the scene in the background, and then the shell and Home load as on any launch.
- **Tap**: `AppDelegate` is the `UNUserNotificationCenterDelegate`; a tap calls `Router.openMessages(thread:)`, which
  opens `/direct/t/<id>/` through the normal presentation (Messages tab, thread pushed) or just the tab.

Limits: iOS decides when a refresh runs (typically within an hour, often much later, never with Background App
Refresh or Low Power Mode off, rarely after a force quit), so notifications are late and can be skipped. A thread
that is still unread in the baseline does not notify again for a further message until it has been seen read (in
the app, or read elsewhere and seen so by a later check). Comparing a hash of the row's preview text instead was
considered and not done: the preview line carries a relative time ("2h") in unobserved markup, so it would re-announce
an unread thread on every run. Detection depends on Instagram's markup and can stop working when it changes.

Privacy: nothing leaves the device. Stored state is the baseline above plus the on/off flag. The baseline is cleared
on sign out, whenever the session is seen signed out, and when the feature is turned off; the on/off flag is kept
across sign out. A display name appears only in the local
notification, shown to the signed-in user on their own device. Diagnostics (DEBUG) log counts and enumerated
outcomes only, never names or thread ids. DEBUG builds take `SHELL_INBOX_CHECK=1` to run one check four seconds
after launch with the app active and post its notifications (a missing baseline counts as empty).

## 4. Conventions

- Swift: `@MainActor` for anything touching WebKit or UIKit. No force unwraps outside
  `Bundle` resource loading. Small files, one type per file, doc comment on each type.
- JS: ES2020, no build step, no dependencies. Every JS behaviour change has a node test in
  `Tests/`. Keep `FeedFilter.js` exporting its pure functions for tests.
- Selectors: document every Instagram DOM assumption in `docs/DOM-NOTES.md` with the
  selector, what it finds, and the fallback when it fails.
- Diagnostics: DEBUG only, counts and enumerated reasons only. Never log usernames, post
  content, cookies, or request bodies. DEBUG builds also write sanitized Home page
  outlines (`Library/Caches/page-outline-<capture>-<n>.json`, last 12; captures `ready`,
  `ready-3s`, `refresh-start`, `refresh-loading`, `refresh-end`, `scrolled`) with structure only:
  tags, roles, allowlisted ARIA labels, our data-* names, positions, rects and href shapes; no
  text, URLs or usernames; extra `main` (outline rooted at `main`) and `bars` (nav/header/fixed/sticky subtrees) sections (`hrefShape`, `outlineTree` in Bridge.js, tested in `Tests/outline.test.cjs`).
  `marks` includes `topBarShown` (a partial or kept web top bar) and a `palette` field records the computed
  `--ig-primary/secondary/elevated-background` and the body background as numbers only.
  The Search tab adds three captures with the same files and retention: `search-ready` (when
  the page reports ready), `search-ready-3s` (3 s after that) and `search-focus` (1 s after the
  search field gains focus, from the `searchFocus` bridge message). Their `page` also has a
  `searchField` section (`null` when absent): the outline subtree (depth <= 6, <= 80 nodes) of the
  `data-native-search-field` box that `tabScanSearch` marks, with its `data-native-*` marks in each node's `data`.
  Two question captures help find why a flow fails on a device (Home and post pages only; DEBUG; same files; the 6 newest
  of each are kept in addition to the 12-file budget so one cannot push out the other): `dialog-open` (400 ms after a
  `[role="dialog"]` first appears, at most one per 2 s, from the `dialogOpen` bridge message) adds a `dialog` section to
  `page`: `{count, rect, nodes}`, the outline of the topmost dialog (depth <= 14, <= 200 nodes; fixed share-sheet labels
  such as "Add to story" and "Copy link" appear as `aria`/`ui`, every other label is `<other>`, no text); and
  `nav-blocked` (a navigation dropped by Bridge.js, FeedFilter or the Router; at most one per 2 s) adds a native
  `blocked` object `{shape, decision}`: the link's shape (`hrefShape` / `RouteShape`, e.g. `/reel/<code>/?igsh=<v>`, no
  ids, handles or query values; `<none>` for a button) and the decision kind (`bridge-block`, `feed-pushstate`,
  `reels-button`, `router-reels`, `router-external`). Owner steps: open a post's share sheet, wait
  3 s, then pull `Library/Caches/page-outline-dialog-open-*.json` and `page-outline-nav-blocked-*.json`.
  Message notifications add `inbox-ready` (the Messages tab's page when ready, and every watcher run; §3.7), same files and retention.
- Commits: small, imperative subject, body says *why*. Run the checks in §5 before every
  commit.

## 5. Checks (run before every commit)

```sh
CHECK_TMP=<scratch dir> Tools/check.sh
```

It runs, each reported on one line, and exits non-zero if any fails:

- `node --test Tests/*.test.cjs`;
- the Swift checks: `swiftc` over the pure sources listed once at the top of `Tools/check.sh`
  plus `Tests/*.swift`, then the resulting binary;
- the Debug simulator build (`xcodebuild … -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO`),
  which fails on any compiler warning.

Logs, module cache and derived data go to `$CHECK_TMP` (default `$TMPDIR/ig-check`; pass an
explicit path where `$TMPDIR` is unavailable). `--no-build` skips the build. The script does
not use git.

Simulator smoke (a booted iPhone simulator is available via `xcrun simctl`):
`Tools/simshots.sh <udid> [dir]` installs the Debug build and captures every tab live and on its
skeleton, a pushed page, the failure state and the offline banner. DEBUG builds read `SHELL_TAB`,
`SHELL_SKELETON_PREVIEW=1`, `SHELL_FAILURE_PREVIEW=1`, `SHELL_OPEN_URL`, `SHELL_OPEN_URLS`,
`SHELL_OFFLINE`, `SHELL_MEMORY_WARNING`, `SHELL_STALE_AFTER`, `SHELL_POP`, `SHELL_PRESENT`, `SHELL_INBOX_CHECK` (read in `AppDelegate`) and
Home's fixture harness `SHELL_HOME_FIXTURE`/`SHELL_HOME_DEMO` (passed as `SIMCTL_CHILD_…` to
`xcrun simctl launch`; `Sources/Support/DebugLaunchOptions.swift`). `Tools/sim-memory.sh <udid>` prints the app's and its
WebKit processes' resident memory (host RSS; compare runs on one machine only). `Tools/launch-timing.sh
<udid> [runs]` reinstalls the app and prints launch milestones for a fresh-install launch and
warm launches; the first launch after a fresh install spends several seconds starting WebKit,
and timings on a loaded machine vary widely, so compare builds in alternating runs. Agents
cannot sign in to Instagram; signed-in flows are validated by the owner on device, so log what
needs device validation in `docs/DEVICE-CHECKLIST.md`.

## 6. Phases

1. **Foundation** — native shell, pages, router, bridge, skin, skeletons, Home header and
   stories hosting, filter preserved. One architect agent.
2. **Fidelity (parallel)** — Home feed polish; navigation and transitions; Search and
   Profile tabs; hardening and tests.
3. **Integration review** — director review, simplification pass, device checklist, PR.

## 7. Decision notes

**Decision (2026-12-15): audit-driven native-feel round (0.6.0, build 16).** Three audits (native feel, web layer,
Swift) found the remaining gaps to native Instagram; seven packages fixed them (findings F1–F17, A1–A6, B1–B4,
C1–C12, D1–D10, E1–E5 and the native-feel list). Decisions taken:

- **Pure-black palette:** native and web dark surfaces are #000 with #262626 separators; the skin forces Instagram's
  background variables to black (§2, §3.5); the saved theme key moved to `theme.background.v2`.
- **Full-width back swipe:** on pushed pages, yielding to horizontal scrollers not at their start (§3.2 Back).
- **Private API for the keyboard bar:** a runtime subclass of `WKContentView` removes WebKit's form accessory bar
  (§3.2), accepted for this sideloaded personal app; it degrades to doing nothing.
- **Viewport lock:** a page script fixes the scale at 1 and pinch is disabled (§3.2).
- **Scan throttling:** FeedFilter scans at most every 150 ms on an animation frame (a timer when hidden), stops
  watching text and image `src`, skips pages that cannot hold posts, and caches per-card facts; Bridge.js throttles
  banner scans (1 s), backs off the Following-bar search and samples the theme only on ready and route changes.
- **Partial top bars:** web top bars keep their actions instead of being hidden whole (§3.2), styled from attributes
  in NativeSkin.css with no inline styles.
- Also: launch storyboard mirroring the splash and a 3 s splash cap (§3.1); pull-style refresh for re-taps and the
  foreground refresh (§3.3); no push haptic (§1); Profile username discovery and the native menu sheet (§3.1); the
  bridge message buffer and per-page theme memory (§3.4); signed-out rebuild of stale tabs (§3.2).
- **Messages tab glyph (owner's choice, 2026-12-15):** the Messages tab shows a paper plane (outline, filled when
  selected) instead of the Messenger bolt-in-bubble. The owner also confirmed: the tab order stays Home/Search/Messages/Profile,
  the tab-change haptic stays, and "Paid partnership" posts stay hidden as ads.
