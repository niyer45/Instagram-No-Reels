import UIKit
import WebKit
import ObjectiveC

/// Removes WebKit's form accessory bar ("‹ › Done" and its AutoFill button) above the keyboard,
/// which native Instagram does not have.
///
/// WebKit returns that bar from `inputAccessoryView` of its private content view (`WKContentView`,
/// the first responder while a field is focused). This gives each web view's content view a
/// runtime subclass of its own class whose `inputAccessoryView` (and `inputAccessoryViewController`)
/// return nil. Private API, acceptable for this sideloaded personal app (docs/DIRECTION.md).
///
/// Defensive: when the content view is not found or the runtime refuses the class, nothing
/// changes and the bar simply stays; nothing here can crash on a WebKit change.
@MainActor
enum KeyboardAccessoryRemoval {
    private static let suffix = "_InstagramNoInputAccessory"

    static func install(on webView: WKWebView) {
        guard let content = webView.scrollView.subviews.first(where: { NSStringFromClass(type(of: $0)).hasPrefix("WKContent") }),
              let original = object_getClass(content) else { return }
        let originalName = NSStringFromClass(original)
        guard !originalName.hasSuffix(suffix), let subclass = subclass(of: original, named: originalName + suffix) else { return }
        object_setClass(content, subclass)
    }

    /// The accessory-free subclass of `original`, created once per WebKit class.
    private static func subclass(of original: AnyClass, named name: String) -> AnyClass? {
        if let existing = NSClassFromString(name) { return class_getSuperclass(existing) == original ? existing : nil }
        guard let created = objc_allocateClassPair(original, name, 0) else { return nil }
        let returnsNil: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
        var added = false
        for selector in [#selector(getter: UIResponder.inputAccessoryView), #selector(getter: UIResponder.inputAccessoryViewController)] {
            guard let method = class_getInstanceMethod(original, selector) else { continue }
            if class_addMethod(created, selector, imp_implementationWithBlock(returnsNil), method_getTypeEncoding(method)) { added = true }
        }
        guard added else { objc_disposeClassPair(created); return nil }
        objc_registerClassPair(created)
        return created
    }
}
