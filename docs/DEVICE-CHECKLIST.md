# Device checklist (0.6.0, build 16)

Everything below could not be verified in the simulator because nobody can sign in to
Instagram there. Install the Debug build over the previous installation (same team
and `com.local.following`, so the login persists) and tick each item. Note failures with
the page, what you did and what you saw; never paste usernames or post content.

The simulator checks used the logged-out pages and `Tests/fixtures/home-feed.html`. Items changed by the
2026-12-15 round are corrected in place; its new items are in "Round of 2026-12-15" at the end.

## Launch and sign-in

- [ ] Installing over the previous build keeps you signed in and launches into the new shell (not a black screen).
- [ ] The splash shows only at launch and ends as soon as Home's feed and its Stories tray are ready, cross-fading straight into the feed (or the login page) within a few seconds; no grey skeleton in between, no blank frame, no white flash, no second splash, and no Instagram website splash or spinner.
- [ ] Warm launches (app killed from the switcher, reopened) reach the feed within about 2-3 s on a good connection.
- [ ] Signed in, the first page after launch is the Following feed with working links (tapping a profile pushes it); nothing behaves as if the first page were "still loading" (the pre-warmed feed is adopted by Home).
- [ ] Status bar, Home header and tab bar use the pure-black dark surface with no white or grey flashes on launch, tab switches or pushes.
- [ ] On the login page the status bar and tab bar match its grey surface; after signing in everything returns to Instagram dark, and nothing stays light or grey across relaunches.
- [ ] Sign-in from the Home tab (including "Save your login info?") ends on the Following feed with the native header and Stories tray, not a login page left in the Home tab; Search, Messages and Profile that showed login show their own pages afterwards without a further reset.
- [ ] Right after signing in (or after Sign out, then sign in), tapping Profile at once shows your profile, not a skeleton that never ends.
- [ ] On the login and sign-up pages, Terms, Privacy, Data Policy, Locations and "About" links push a page with a back chevron; nothing resets the tabs and you are not treated as signed in.
- [ ] "Log in with Facebook" on the login page shows a short explanation instead of opening Facebook.
- [ ] Sign out (with confirmation) returns every tab to Instagram's login; signing in again returns to the Following feed in all tabs.
- [ ] Visit Search and Profile while signed out, then sign in on Home: Profile shows its native header (username, chevron, menu with Sign out) and Search its caught-up state and Cancel, not a plain page header.
- [ ] Switch between a tab showing the grey `/accounts/login/` page and a tab showing the dark logged-out landing: the status bar and tab bar follow the visible page each time (the page colour is only re-sent when it changes, so a stale colour is possible).

## Home

### Header

- [ ] The native header shows Instagram's real wordmark (not the script-font fallback) on the very first launch, about 103 pt wide and 16 pt from the left edge; it does not change size when the captured one replaces it. The heart is the only button on the right, 16 pt from the right edge with a 44 pt touch target; there is no Messenger icon.
- [ ] Scrolling down less than about 8 pt does nothing; scrolling further slides the header away with the content, and scrolling up brings it back. Releasing mid-way snaps it fully shown or fully hidden (a flick follows its direction). At the top of the feed it is always fully shown, it never covers the status bar, and there is no stutter.
- [ ] Re-tapping Home while scrolled down brings the header back at once as the feed scrolls to the top.
- [ ] Scrolling down and back up on Home never shows Instagram's web "Following" bar (or any web bar) under or instead of the native header; nor does pull to refresh.
- [ ] Heart pushes Notifications on Home with a back chevron and title.
- [ ] Home's skeleton gives way as soon as the first post at the top is shown, rather than after the whole feed loads; the top of the feed is never blank after the skeleton goes.

### Feed

- [ ] The Stories tray shows your stories row and scrolls horizontally; a vertical drag that starts on the tray scrolls the feed, and a horizontal drag scrolls the tray only. Grey rings show while it loads.
- [ ] No Reels, ads or suggested posts; posts older than two days stop at the caught-up card; "View older posts" and scrolling past the card continue into older posts.
- [ ] Every post from followed accounts appears (compare with Instagram's app for the same hour).
- [ ] No ads, suggested posts or Reels appear.
- [ ] A video post from a followed account appears and plays.
- [ ] Content filters shows state "filtered" and never asks to import a following list on Home.
- [ ] The caught-up card shows a gradient ring with a check, "You're all caught up", grey "You've seen all new posts from the past 2 days." and a blue "View older posts" that loads older posts.
- [ ] Post cards: edge to edge with no card border; 32 pt round avatar; bold 14 pt username followed by grey "• 2h"; 24 pt heart, comment and share on the left, bookmark on the right; bold like count; grey "View all N comments"; small grey timestamp ("2 hours ago"). Note any element that still looks like the website (and which one); selectors are in DOM-NOTES "Home feed skin".
- [ ] No "Add a comment…" field under feed posts; the comment glyph still opens comments.
- [ ] Only if Instagram itself renders light for you, native surfaces follow (header, wordmark, heart, tray rings, card text); nothing is half light, half dark.
- [ ] Scrolling a long Home feed stays smooth.

### Pull to refresh

- [ ] The header stays put and the native spinner shows in the gap below it, above the tray. After release the pulled distance holds until the new feed is ready, then header, tray and posts settle up together with no blank flash; the tray keeps showing the previous stories (no grey rings flash) until the new tray is measured.
- [ ] During the refresh there is exactly one stories row (the previous one, in the snapshot; no second row from Instagram's page or the reloading tray), no Instagram web bar or any web content in the gap under the header, and the previous feed stays until the new one is ready. Repeat with a slow connection (Network Link Conditioner) and with Airplane Mode (the page must not stay blank).
- [ ] Sound: on a post or story with audio, tap the speaker/unmute control: sound plays, including with the ringer switch on silent; other apps' audio (music) stops only when you unmute; the control is visible and tappable on posts and in the story viewer. Note its label if it differs from DOM-NOTES "Sound".

## Stories

- [ ] Tapping a story on Home, or a story ring on another profile, opens the viewer full screen: no tab bar, no status bar, no home indicator.
- [ ] Swiping down drags the viewer with your finger (the page shows behind it) and closes it after about 120 pt or a quick flick; a shorter, slow drag springs back.
- [ ] Instagram's own close "X" closes the viewer.
- [ ] A left-edge swipe closes the Home viewer.
- [ ] After closing, the page underneath is exactly as before: Home with the tray in place, or the profile at the same scroll position, with no reload.
- [ ] Tapping through a story and swiping sideways between people still work.
- [ ] Tapping a username inside the viewer closes it and pushes that profile.
- [ ] Open a story from a ring on a pushed profile and close it with Instagram's "X": you are back on that profile once, not on a second copy of it pushed on top (if Instagram's close navigates to the profile instead of going back, the Router pushes it again).
- [ ] Swipe the Home viewer down: if it does not close by itself, the screen accepts taps again within about a second (the invisible container waits 1 s before dismissing).
- [ ] "View story signed in?" prompts, if Instagram shows them, are confirmed automatically once.
- [ ] Logged in, the Stories tray never turns the Home tab into a login page (e.g. after a long time in the background). If the tray lands on a login or "Save your login info?" (`/accounts/onetap/`) page, the tray disappears and Home stays on the feed.

## Navigation

### Tab bar

- [ ] Four tabs: Home, Search, Messages, Profile. No web tab bar is visible on any page (Home, Search, Profile, post, inbox, thread, settings).
- [ ] Unselected tabs show outline glyphs; the selected one is filled (Home, Messages with the bolt knocked out) or bold (Search).
- [ ] Tab switches keep each tab's page and scroll position (scroll Home, visit Search and Profile, come back).
- [ ] Re-tapping the selected tab scrolls to top; again pops pushed pages; again at the root refreshes Home, Messages and Profile with the spinner over the current content (no skeleton). Search does nothing more.
- [ ] A light haptic (selection tick) on tab changes; pushes and going back have no haptic.

### Pushed pages

- [ ] Tapping a post, profile, comments ("View all … comments"), likes, a followers/following count, a hashtag, a location or a notification row pushes a page with the standard slide, a native back chevron and a title; no instant in-place swaps.
- [ ] Titles: "Post", "Comments", "Likes", the username on profiles and on followers/following lists, "Notifications", your username on the inbox, the other person's name on a thread, "New message", "Edit profile" (or Instagram's heading) on settings pages, "#tag" on hashtag pages.
- [ ] A #hashtag or location (caption, search result) pushes a page with a back chevron instead of jumping to the Search tab. Its posts show (Reel tiles hidden, no hole in the grid).
- [ ] Interactive swipe-back works on every pushed page from the left edge and from a rightward swipe anywhere on the page (full-width back swipe; details under "Round of 2026-12-15").
- [ ] Open a post or profile from Home, from a profile and from the inbox, then swipe back: the page underneath still shows what it showed before (no copy of the opened page, no reset to the top). If it did reset or reload once, note which page.
- [ ] Liking, following, opening the comment composer and expanding captions stay in the page (no push).
- [ ] Profile Posts/Tagged switching stays in the page.
- [ ] Open a profile's followers list, then swipe back: the profile shows no followers dialog left open underneath (if Instagram opens the list as an in-page dialog while the native push happens).
- [ ] No blank strip between the native header and the profile header (or any page's content) on pushed pages; on Home the first post sits right under the Stories tray with no gap or overlap.
- [ ] The web top bar is never visible on any page type, except the action buttons of a partial bar (New message "Chat", thread call/info, another profile's "…", a settings "Done"), which sit in a transparent strip under the native header.
- [ ] Reels links and the profile Reels tab do nothing, silently (no alert, nothing opens).

### Messages

- [ ] The inbox header compose button opens a new-message page.
- [ ] Inbox and thread pages have no duplicate web header, the composer works with the keyboard, and the tab bar does not cover the composer.
- [ ] A message thread hides the tab bar: it slides away with the inbox on push and comes back with the inbox on pop, including an interactive swipe-back; a cancelled swipe-back keeps it hidden. The composer sits at the bottom edge above the home indicator, not 49 pt above it.
- [ ] Pages opened from a thread (e.g. the other person's profile) also have no tab bar; popping back to the inbox restores it.

### External links, prompts and dialogs

- [ ] Bio links and links in captions open in an in-app Safari sheet with a Done/close button; closing it returns to the same page. App Store badges and "Open in app" prompts do nothing and show no alert.
- [ ] Email/phone buttons on business profiles open Mail/Phone.
- [ ] No "Open app" / "Use the app" / "Get the app" banners, no "See full profile in the app" dialog and no "Get the full experience" overlay on any page; the page scrolls normally.
- [ ] Real dialogs still appear and work: unfollow confirmation, post options menu, login challenge / two-factor code, "Save your login info?".

## Search

- [ ] Search opens with Instagram's search field and no web header above it; account results work. The field is a 36 pt rounded grey field with a magnifier and a grey "Search" placeholder; typing is 16 pt and the page does not zoom on focus. Only one magnifier.
- [ ] Focusing the field slides in "Cancel" at the right; Cancel clears the text, hides the keyboard, hides itself, and the caught-up view returns. Only one Cancel is visible.
- [ ] While idle (no focus, no query) the native caught-up view (ring check, "You're all caught up", grey text) shows below the field; it fades out on focus or typing.
- [ ] Results: 44 pt round avatars, bold username, grey full name below, verified badge kept. Dragging the results hides the keyboard but keeps the query.
- [ ] Tapping a result pushes that profile with a back chevron (no in-place swap); the first tap works even with the keyboard up.
- [ ] Submitting a keyword search (`/explore/search/keyword/?q=…`) pushes a results page titled with the query, with a back chevron; nothing strands you without a back control.
- [ ] No Explore media grid anywhere on the Search tab.

## Messages tab

- [ ] The tab shows the inbox with your username as the title and a compose button; no web header under it.
- [ ] Opening a thread pushes it on the Messages tab and hides the tab bar; back returns with the bar.
- [ ] The Home heart pushes Notifications on Home; its red dot shows for unread activity and clears after opening.
- [ ] Re-tapping Messages scrolls to top, then pops to the inbox, then reloads.
- [ ] Pull to refresh on the inbox.

## Notifications

- [ ] Opened from the Home heart, the pushed header reads "Notifications", with no web header under it. Opening Notifications or Settings never signs you out or resets the tabs.
- [ ] Rows: 44 pt round avatar, bold username, grey time, and a trailing 44 pt post thumbnail or a 32 pt rounded Follow (blue) / Following (grey) button, vertically centred.
- [ ] Pull to refresh holds and settles like Home.
- [ ] When Instagram has unread activity, a small red dot appears under the Home header heart within about 30 s (or on the next tab change); it clears when you tap the heart. Note whether the dot ever shows; if never, Instagram's m-web header exposes no indicator (DOM-NOTES, Unread activity).

## Profile

### Tab bar avatar

- [ ] The Profile tab shows your avatar in a 24 pt circle after the first page loads, with a thin ring and a small gap when selected; before the avatar is known it shows the person glyph.
- [ ] Relaunch in Airplane Mode: the Profile tab still shows your avatar immediately (disk cache).
- [ ] After Sign out, the Profile tab returns to the person glyph; relaunch keeps the glyph until you sign in again.

### Own profile

- [ ] Header: your username in bold on the left with a small down chevron and the menu on the right (no "+"); no web header under it.
- [ ] The chevron opens Instagram's account switcher if Instagram's page has one; otherwise nothing happens (no error).
- [ ] Menu opens a native half-height sheet with a grabber: Settings and activity (pushes Instagram's settings; note which page `/accounts/edit/` shows and whether `/accounts/settings/` would be the better hub), Content filters (opens the sheet), Sign out (asks to confirm).
- [ ] No blank strip between the native Profile header and your profile once the page has loaded and stopped changing.
- [ ] Pull to refresh holds and settles like Home.
- [ ] Profile header: 90 pt avatar, counts with bold numbers, bio, Edit profile / Share profile as two equal 32 pt rounded grey buttons.
- [ ] Posts / Tagged strip with Instagram's icons and a line under the selected one; no Reels tab.
- [ ] Grid: three columns of 3:4 portrait tiles with 1 pt gaps, edge to edge.

### Pushed profiles

- [ ] Profiles pushed from Search, a post or a comment get the same skin, with Follow (blue) / Following / Message buttons.

## Settings and filters

- [ ] Settings and other pushed pages have no duplicate web header.
- [ ] Settings → Change password (`/accounts/password/change/`) pushes normally and keeps its header; afterwards Home and Profile still behave as signed in (no tab reset after returning).
- [ ] Settings links to Accounts Center (`accountscenter.instagram.com`) open in the Safari sheet; note whether that page asks you to sign in again there.
- [ ] Instagram's own settings menu still contains "Following filter settings", which opens the native sheet.
- [ ] The Content filters sheet also opens from the Profile menu; it shows dark inset groups with outline icons.
- [ ] In the sheet, counts update, "Reload Home" reloads the feed, and Import following.json, Remove imported list, Sign in and Sign out (with confirmation) all work; importing and removing `following.json` changes filtering without restarting.

## Message notifications

Needs a second Instagram account to send you messages. The Debug build can run one check at once: launch it with
`SHELL_INBOX_CHECK=1` (Xcode scheme, Arguments, Environment Variables); it checks four seconds after launch and shows
its notifications while the app is open.

- [ ] Content filters sheet: "Message notifications" is off by default, with the note "iOS checks for new messages in the background every so often, usually within an hour. Notifications are not instant."
- [ ] Turning it on shows the iOS permission prompt. Allow: the toggle stays on. Refuse: the toggle stays off and the sheet says where to allow it.
- [ ] Existing unread messages at the moment you turn it on do not produce notifications later.
- [ ] Immediate check (Debug, `SHELL_INBOX_CHECK=1`): send yourself a message from the other account, launch, wait about 10 s: a banner "New message from <name>" appears while the app is open. Report what happens if it shows "New message" without a name, or never appears.
- [ ] Background: with the toggle on, send a message from the other account, background the app (Home), and wait; a notification appears, usually within an hour (note how long it took; Background App Refresh and Low Power Mode must allow it).
- [ ] Tapping the notification opens the Messages tab with that thread pushed (from the lock screen, from the app in the background, and after force quitting the app).
- [ ] With the app open on the Messages tab, a new message does not produce a notification, and after leaving the app no notification arrives for threads you already saw.
- [ ] Turning the toggle off stops notifications (send another message and wait).
- [ ] Sign out: no notifications arrive afterwards, and signing back in with the toggle still on starts again without announcing old unread threads.
- [ ] The Debug build writes `page-outline-inbox-ready-<n>.json` (Library/Caches) after a check or opening Messages; if notifications are wrong, send that file (structure only, no text) together with `filter-diagnostics.json` so the unread selectors can be corrected. The outline shows row structure only (labels masked, no font weights or colours), so also note how many unread threads the inbox showed.
- [ ] Detection: after a Debug check, the latest `inbox-check` event in `filter-diagnostics.json` has an `unread` count equal to the number of unread threads the inbox shows (0 when all are read).
- [ ] **Background WebKit (unverified, decides whether the feature works at all):** run the Debug build from Xcode, turn the toggle on, send yourself a message, press Home, pause in the debugger and run `e -l objc -- (void)[[BGTaskScheduler sharedScheduler] _simulateLaunchForTaskWithIdentifier:@"com.local.following.inbox-refresh"]`, then continue. Within about 25 s the last `inbox-check` event shows `mode` `background`: `completed` (with `new` 1 and a notification) means the hidden web view ran in the background; `timed-out` means WebKit suspended it and background notifications cannot work as built. Note the event's `scene` value (1: the app's window existed).
- [ ] Same check from a real refresh, not simulated: leave the toggle on overnight with the app in the background (not force quit) and read the `inbox-check` events the next morning (`scene` 0 is a launch without a window).
- [ ] Reply after reading: tap a message notification (or open the thread in the app), read it, press Home, then send another message to the same thread from the other account and background-wait: a second notification arrives at the next check.
- [ ] A thread you saw unread in the Messages list while the app was open (without opening it) is not announced after you leave the app.
- [ ] Turning notifications off for the app in iOS Settings after enabling the toggle: the toggle still shows on and nothing is announced (checks run and skip); allowing them again resumes without turning the toggle off and on.
- [ ] Launch: Home still adopts the pre-warmed web view (the Debug `launch-timing.json` in Library/Caches lists `home-prewarm` right after `scene`), and the first page is the feed with working links.

## Offline and recovery

### Loading

- [ ] Every page shows its skeleton while loading (feed cards, profile header + grid, search rows, inbox rows, list rows), then cross-fades to content.

### Offline

- [ ] Turn on Airplane Mode while on Home: a grey "No internet connection" strip slides in under the Home header (under the page header on other pages). Turning Airplane Mode off slides it away within a second or two.
- [ ] With Airplane Mode on, pull to refresh Home or open a profile: the page shows "Couldn't refresh feed" / "Couldn't load profile", "No internet connection…" and a blue Retry button (not a blank page and not Instagram's own error).
- [ ] Turning Airplane Mode off while that failure is showing reloads the page by itself, without tapping Retry.
- [ ] Retry while still offline shows the failure again after the load fails; it never leaves an endless skeleton.
- [ ] VoiceOver: the banner is announced when it appears; Retry reads "Retry, button"; while a skeleton or failure shows, swiping does not reach the hidden web page underneath.

### Foreground refresh

- [ ] Leave the app in the background for under 30 minutes (e.g. 5 minutes), return: every tab shows exactly what it showed, Home at the same scroll position; nothing reloads.
- [ ] Leave the app in the background for over 30 minutes, return on Home: Home shows the spinner over the old feed, then the top of a fresh feed (other tabs unchanged).
- [ ] Same, but return while on another tab: that tab is unchanged; Home reloads when you next tap it.
- [ ] After the app is backgrounded for a long time (web content process killed), returning reloads the visible page and scrolls it back to where you were; other tabs reload when shown, at their scroll position; never a blank view.

### Memory

- [ ] Push five or more pages in one tab (profile → post → profile → post → profile …), then swipe back one at a time: every page comes back with its content (deep pages briefly show their last image, then reload), and swipe-back keeps working.
- [ ] After a long session across all four tabs (many pushes, story views), the app is not killed in the background more often than before.
- [ ] With Home scrolled down, visit other tabs and use other heavy apps until iOS warns about memory (or use Xcode's Debug → Simulate Memory Warning on device): returning to Home reloads it near the previous scroll position where the reloaded feed is long enough; Search and Messages reload their pages.
- [ ] After such a memory warning, Search still hides the keyboard when you drag its results.
- [ ] With a link open in the Safari sheet, trigger a memory warning, then close Safari: the page underneath comes back from its snapshot and reloads (it was off screen), never blank.

## Round of 2026-12-15

Items from the 2026-12-15 fix round (0.6.0, build 16). Debug captures named here are in `Library/Caches`.

### Launch and appearance

- [ ] Cold launch (delete and reinstall, or restart the phone first, because iOS caches launch screens): the logo and branding are on screen from the first frame and do not jump when the splash takes over.
- [ ] On a slow network the splash is gone within about 3 s, with Home's skeleton after it.
- [ ] Cold launch from a message-notification tap: the splash ends as soon as Messages is shown.
- [ ] Cold launch: Home becomes ready reliably (early bridge messages are buffered, not lost).
- [ ] Native bars are pure black with #262626 hairlines, with no visible seam against the page; Instagram's pages are black too outside sign-in, and the sign-in page keeps its grey surface.
- [ ] The DEBUG outline's `palette` field shows 0,0,0 for the backgrounds on a signed-in page.
- [ ] The native bar colour does not flicker while scrolling any page.
- [ ] Popping back from a page with a different surface colour restores the right native bar colour.
- [ ] Tab glyphs and the profile avatar do not dim while pressed; glyph colour and centring are unchanged in light and dark.
- [ ] Messages tab shows a paper plane: outline when unselected, filled when selected, same size and weight as the other tabs.

### Tab bar and refresh

- [ ] Re-tapping Home, Profile or Messages at the top shows the spinner over the existing content (on Home 60 pt plus the header height below the top, in the gap under the header), with no skeleton; Home's Stories tray refreshes too.
- [ ] Returning after 30+ minutes with Home on screen shows the spinner over the old feed; returning on another tab leaves it, and Home refreshes when next shown.
- [ ] Re-tapping a tab or the back chevron during a push does not corrupt the stack.
- [ ] Tapping the status bar scrolls the visible page to the top on each tab, under a pushed page, after closing a modal, and on Home with the tray showing (also after opening and closing a story). If it does nothing on Home, note it (the feed's carousels are scroll views too).

### Home

- [ ] Scroll to the end of the feed and bounce: the header stays hidden.
- [ ] Go offline with the header collapsed, half-collapsed and snapping: the "No internet connection" banner sits right under the header with no gap.
- [ ] Open a web dialog on Home (share sheet, post "…" menu): the header fades out, the dialog starts below where the header was, and its Close can be tapped; the header returns when the dialog closes.
- [ ] Open a story, background the app for over 30 minutes, return: the viewer still shows the story; Home reloads within about 0.5 s of closing the viewer.
- [ ] Scroll Home deep, push pages or trigger a memory warning so Home unloads, then return: Home comes back near the old position within 8 s, and touching the feed during that stops the restore.
- [ ] Scroll position on Home is kept after a tap that pushes a page.
- [ ] The caught-up card sits before the first post older than two days; "View older posts" keeps the card in place and removes only its button.
- [ ] The Following feed is unchanged after Instagram rewrites the address to `/` (same filtering, same tray).
- [ ] Scrolling the feed and typing in composers stay smooth.

### Pull to refresh

- [ ] Pull to refresh offline: the feed stays, with only the banner (no failure view).
- [ ] Pull again during the settle animation: no stuck spinner, and later pulls still work.
- [ ] Tapping during the refresh hold or the skeleton does nothing.
- [ ] Return from 20+ s in the background while a page is loading: no flash of "Couldn't load".

### Navigation and back swipe

- [ ] On a pushed post, a right swipe mid-screen goes back. A carousel past its first image scrolls back instead; at its first image a right swipe goes back.
- [ ] Profile highlights on a pushed profile keep their horizontal swipe.
- [ ] Tab roots and Home's Stories tray never trigger a back swipe.
- [ ] Double-tapping the Home heart, the compose button or a link pushes one page; double-tapping the header back button pops one page.
- [ ] An overlay post dialog that routes gives a single push.
- [ ] "Go to post" in a "…" menu: after swiping back, the menu is closed and the page did not go back in history.
- [ ] No haptic on push.

### Messages and keyboard

- [ ] Thread, New message and comments: the composer sits on the keyboard and follows it down when the conversation is dragged.
- [ ] New message, then pick a person: Back from the thread returns to the inbox.
- [ ] A notification tap while the story viewer, Safari, the Content filters sheet or an alert is up closes it and shows the thread; the Stories tray shows rings afterwards, not a story.
- [ ] No "‹ › Done"/AutoFill bar above the keyboard on the search field, DM composer, comment box or login fields; the keyboard and AutoFill passwords still work.
- [ ] Focusing the comment box, DM composer or search field does not zoom; pinch does nothing; no vertical scroll indicator.
- [ ] Message text can be selected and copied without fighting Instagram's long-press menu.
- [ ] The comment composer is visible on `/p/<code>/` and `/p/<code>/comments/`.
- [ ] Inbox and notification rows and search results show a pressed background.

### Partial web top bars

- [ ] On `/direct/new/`, a thread (with and without a story ring), another profile and `/accounts/edit/`, "Chat", the call/info buttons, "…" and "Done" show and can be tapped; capture the outline's `bars` section on each.

### Search and pushed content

- [ ] With the offline banner showing, the Search field stays visible.
- [ ] Hashtag and location pages show their posts.

### Profile

- [ ] Fresh sign-in with no cached username: Profile shows the skeleton, then your profile within about 10 s; note whether `/accounts/edit/` redirects to Accounts Center (then it times out to "Couldn't load profile").
- [ ] Retry on that failure view and a tab re-tap both start discovery again.
- [ ] After switching accounts, the Profile tab and its header show the new account.
- [ ] Menu sheet: half height, grabber, rows work, Sign out asks for confirmation.
- [ ] Counts show as columns (number above label); Follow/Message buttons form one row, including when each sits in its own wrapper.
- [ ] A Reel in the profile grid leaves no hole.
- [ ] Profile and follow buttons dim while pressed.
- [ ] "Add account" on your own profile does not flip the page to login content or sign you out.

### Sign-in and session

- [ ] Settings → Change password → "Forgot password?" pushes with a Back chevron, does not sign out and does not clear the message-notification baseline.
- [ ] Log out from Instagram's own Settings page (pushed): every tab returns to Instagram's login as its root (no login page left pushed over Settings); signing in again returns to the Following feed.

### Robustness

- [ ] A JavaScript alert or confirm on a page behind the Content filters sheet does not crash.
- [ ] The header hairline on pushed pages appears only after scrolling.

### Validator follow-ups (2026-12-15)

Plausible risks found in review that only a device can settle.

- [ ] Profile grids with Reels (most profiles): the reflowed grid is three full-width columns of 3:4 tiles with 1 px gaps, no tiny or stretched tiles, and the Posts/Tagged strip and "load more" below it span the full width (NativeSkin.css switches such grids to a CSS grid with `display: contents` rows).
- [ ] The left-edge swipe still goes back every time, also when it starts on a carousel or the highlights row of a pushed page and on a thread with the keyboard up. (53e5669 removed the rule that made the web view's pans wait for the edge swipe; if the edge swipe is unreliable, restore `gestureRecognizer === interactivePopGestureRecognizer` in `shouldBeRequiredToFailBy`.)
- [ ] Horizontal gestures that Instagram drives in script on pushed pages (a post carousel if it is not a scroll view, a swipe on a DM message, any slider) are not taken over by the full-width back swipe.
- [ ] Home's header (wordmark and heart) never disappears while no dialog is visible, including right after launch and after closing the share sheet. Bridge.js reports any new `[role="dialog"]`; since the evening round the header hides only while a covering dialog (`dialogState()` = 2) is open.
- [ ] No page shows dark text on the black background (the palette block paints `html`/`body` black whenever the system scheme is dark, even if Instagram itself renders its light theme).
- [ ] Long-pressing a message in a thread still opens Instagram's own message actions (react, reply, unsend) and does not only start a text selection.
- [ ] Tabs never reset to their roots on their own while signed in (every signed-out signal now rebuilds tabs that have pushed pages).
- [ ] Known, not new: "Forgot password?" from Change password is a login-kind page, so its `ready` still marks the session signed out and clears the message-notification baseline (the item under "Sign-in and session" expects otherwise). Note whether Back to Settings then behaves normally.

### Signed-in simulator round (2026-12-15, evening)

Fixed after the first signed-in simulator run (DOM-NOTES rows marked "seen on the simulator, 2026-12-15"). Most were
confirmed there by screenshot; re-check on a device.

- [ ] Comment icon on a Home post: Comments pushes; after Back and a tab switch the Home root is still the feed (not the comments page under the native header). Same for an inbox row → thread → Back: the inbox root is the inbox.
- [ ] Repeat the comment tap / thread tap quickly twice, and tap the same row again right after Back: one push each time, no loop, no stuck root.
- [ ] Profiles with Reels in the grid: three columns of 3:4 tiles with 1 px gaps, no holes; scrolling loads more rows into the same grid.
- [ ] Your own Profile tab shows no web bar (gear, "username ⌄", Threads) under the native header; the native chevron still opens the account switcher.
- [ ] Profiles show no username line above the counts; another profile's "…" still opens its menu.
- [ ] Comments page: "Add a comment…" sits on the tab bar with the keyboard down and on the keyboard with it up; the comment list fills the space above.
- [ ] Threads (short and long) and New message: the composer sits at the bottom edge (above the home indicator) with the keyboard down, on the keyboard with it up.
- [ ] No round "‹ ›" arrow buttons over feed or thread carousels or the inbox notes row; swiping still pages them.
- [ ] A post's "…" menu on Home: the native Home header stays; the share sheet (or any dialog reaching the top) still hides it until closed.
- [ ] Notifications: no blue bar under "Follow requests" (or under any row after returning to the page).
- [ ] Search results: usernames are white (dark) / black (light) and bold, not link blue.
- [ ] Signed out: no native tab bar on Instagram's landing or login page; "Log in" shows a spinner until the form appears; after signing in the tab bar is back in every tab.
- [ ] Home pull-to-refresh: one Stories row at every moment of the settle (record it); the new tray appears under the landed snapshot as it fades.

### Native header actions (2026-12-15, follow-up)

- [ ] Threads: no strip under the native header; the conversation starts right under it. The native (i) opens Instagram's Details; its own back arrow returns to the conversation. Where Instagram shows call buttons, native phone/video glyphs appear left of (i) (do not place a call to test unless you mean to).
- [ ] Group threads and message requests: the header actions match what Instagram's own bar offered; nothing is lost (an unknown action keeps the old strip).
- [ ] New message: no strip; the native "Next" is grey until a recipient is selected, then blue, and tapping it continues as Instagram's did. Same for any "Chat"/"Done" bars.
- [ ] Other profiles: native "…" at top right; it opens Instagram's menu near the top right; the avatar and counts start right under the header.
- [ ] Own profile: no "Note…" bubble; avatar and counts aligned at the top with no gap.
- [ ] Thread (i): the native header reads "Details" (no (i)), Instagram's own "← Details" row is gone; the native back chevron and a right swipe both close Details and return to the conversation with the contact's name and (i), without leaving the thread. Change nothing inside Details.
- [ ] Another profile's "…" menu opens about 30 pt under the native header at the right, with no blue box around its first item.

### Time to content (2026-12-16)

- [ ] Cold launch: the feed appears within about 5 s on a good connection, including when its first posts are Reels (the feed loads on until a post can be shown, never stuck on a spinner).
- [ ] After launch has settled, the first visit to Search, Messages and Profile shows content at once (no skeleton); the Profile tab shows your own profile, not a login page.
- [ ] Pushes (profile, post, comments, notifications, thread) show content in about 2 s; going back and pushing again still works and the root page under it is unchanged.
- [ ] Nothing is marked seen by pre-loading: no story ring turns grey, no thread loses its unread mark, and the Notifications dot stays until you open Notifications.
- [ ] Memory: with all tabs pre-loaded the app is not killed in the background more often than before (Settings > General > iPhone Storage is not the measure; watch for relaunches when returning to the app).
- [ ] `Tools/page-timing.sh <udid>` (simulator) lists page timings; nothing in it but page kinds and milliseconds.
