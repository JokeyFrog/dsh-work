import Cocoa
import WebKit

// Product login window. Cookies stay in this application's WebKit store; the validated
// platform session is returned only to the parent plugin through its private stdout pipe.
final class Login: NSObject, NSApplicationDelegate, WKNavigationDelegate, NSWindowDelegate {
    let base: URL
    var window: NSWindow!
    var web: WKWebView!
    var timer: Timer?
    var done = false
    var checking = false
    init(base: URL) { self.base = base }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        if #available(macOS 14.0, *) { config.websiteDataStore = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "9BA289B9-A8D7-43B8-A534-20C08791FA07")!) }
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1020, height: 740), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "amr-test-work · 平台登录"
        window.delegate = self
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.check() }
        web.load(URLRequest(url: URL(string: "/api/v2/auth/robot-simple/start?next=%2F", relativeTo: base)!.absoluteURL))
        DispatchQueue.main.asyncAfter(deadline: .now() + 300) { [weak self] in self?.finish(error: "平台登录等待超时") }
    }
    func check() {
        guard !done && !checking else { return }
        checking = true
        web.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { return }
            let matches = cookies.filter { $0.name == "amr_sso_session" && $0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")) == self.base.host }
            guard let cookie = matches.first else { self.checking = false; return }
            var req = URLRequest(url: URL(string: "/api/v2/auth/me", relativeTo: self.base)!.absoluteURL)
            req.setValue("amr_sso_session=" + cookie.value, forHTTPHeaderField: "Cookie")
            req.timeoutInterval = 10
            URLSession.shared.dataTask(with: req) { data, response, error in
                DispatchQueue.main.async {
                    self.checking = false
                    if error == nil, let response = response as? HTTPURLResponse, response.statusCode == 200, response.url?.host == self.base.host, let data = data, (try? JSONSerialization.jsonObject(with: data)) != nil { self.finish(token: cookie.value) }
                }
            }.resume()
        }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let code = (error as NSError).code
        if code != NSURLErrorCancelled { finish(error: "平台登录页加载失败（\(code)）：" + error.localizedDescription) }
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool { finish(error: "已取消平台登录"); return true }
    func finish(token: String? = nil, error: String? = nil) {
        guard !done else { return }; done = true; timer?.invalidate()
        let value = token.map { ["token": $0] } ?? ["error": error ?? "登录未完成"]
        if let data = try? JSONSerialization.data(withJSONObject: value) { FileHandle.standardOutput.write(data) }
        NSApp.terminate(nil)
    }
}
guard CommandLine.arguments.count == 2, let url = URL(string: CommandLine.arguments[1]), ["http", "https"].contains(url.scheme ?? ""), url.host != nil else { exit(2) }
let app = NSApplication.shared
let login = Login(base: url)
app.setActivationPolicy(.regular)
app.delegate = login
app.run()
