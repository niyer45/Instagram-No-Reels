import WebKit

/// Something that handles decoded bridge messages for one web view (a page or the Stories tray).
@MainActor
protocol WebBridgeReceiver: AnyObject {
    func bridge(didReceive message: BridgeMessage)
}

/// The single `instagram` script-message handler. Accepts messages only from the main frame
/// of https://instagram.com or https://www.instagram.com, decodes them strictly and forwards
/// them to the receiver registered for the sending web view.
///
/// A web view can post before its receiver exists (the launch pre-warmed Home document posts
/// `route`, `theme`, `ready` before Home's page adopts it). Such messages are buffered per web
/// view (at most `bufferLimit`, oldest dropped first) and delivered in order once a receiver
/// registers. Delivery is deferred to the next main-queue turn: registration happens inside the
/// receiver's own setup (a page's lazy `webView` getter), which must not be re-entered. Buffers
/// go with their web view (weak keys).
@MainActor
final class WebBridge: NSObject, WKScriptMessageHandler {
    static let handlerName = "instagram"
    static let bufferLimit = 64
    private let receivers = NSMapTable<WKWebView, AnyObject>.weakToWeakObjects()
    private let pending = NSMapTable<WKWebView, Buffer>.weakToStrongObjects()

    private final class Buffer { var messages: [BridgeMessage] = []; var flushScheduled = false }

    func register(_ receiver: WebBridgeReceiver, for webView: WKWebView) {
        receivers.setObject(receiver, forKey: webView)
        guard let buffer = pending.object(forKey: webView), !buffer.flushScheduled else { return }
        buffer.flushScheduled = true
        DispatchQueue.main.async { [weak self, weak webView] in
            guard let self, let webView else { return }
            self.flush(webView)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.handlerName, Self.isTrusted(message.frameInfo),
              let webView = message.webView,
              let decoded = BridgeMessage.decode(message.body) else { return }
        // While a buffer exists (no receiver yet, or a flush pending) later messages queue behind it, keeping order.
        if let buffer = pending.object(forKey: webView) {
            append(decoded, to: buffer)
            return
        }
        if let receiver = receivers.object(forKey: webView) as? WebBridgeReceiver {
            receiver.bridge(didReceive: decoded)
            return
        }
        let buffer = Buffer()
        append(decoded, to: buffer)
        pending.setObject(buffer, forKey: webView)
    }

    private func append(_ message: BridgeMessage, to buffer: Buffer) {
        buffer.messages.append(message)
        if buffer.messages.count > Self.bufferLimit { buffer.messages.removeFirst(buffer.messages.count - Self.bufferLimit) }
    }

    /// Delivers a web view's buffered messages in order. A message handler may re-register or
    /// drop the receiver, so the receiver is looked up for every message.
    private func flush(_ webView: WKWebView) {
        guard let buffer = pending.object(forKey: webView) else { return }
        pending.removeObject(forKey: webView)
        for (index, message) in buffer.messages.enumerated() {
            guard let receiver = receivers.object(forKey: webView) as? WebBridgeReceiver else {
                // The receiver went away mid-flush: keep the rest for the next one.
                let rest = Buffer()
                rest.messages = Array(buffer.messages[index...])
                pending.setObject(rest, forKey: webView)
                return
            }
            receiver.bridge(didReceive: message)
        }
    }

    static func isTrusted(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        return frame.isMainFrame && origin.protocol == "https"
            && ["instagram.com", "www.instagram.com"].contains(origin.host.lowercased())
            && (origin.port == 0 || origin.port == 443)
    }
}
