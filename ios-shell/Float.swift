import UIKit
import WebKit
import SafariServices

@main
final class FloatApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = FloatViewController()
        window = w
        w.makeKeyAndVisible()
        return true
    }
}

final class FloatViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let home = URL(string: "https://lyro-float-phone.netlify.app/")!
    private let web: WKWebView = {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "FloatLyro/1.0"
        return WKWebView(frame: .zero, configuration: config)
    }()
    private let status = UILabel()
    private let retry = UIButton(type: .system)
    private let panel = UIStackView()
    private var downloads = [ObjectIdentifier: URL]()
    private var transferDirectory: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("FloatExports", isDirectory: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 1, green: 0.988, blue: 0.95, alpha: 1)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.isOpaque = false
        web.backgroundColor = .clear
        web.frame = view.bounds
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(web)
        status.font = .preferredFont(forTextStyle: .body)
        status.textAlignment = .center
        status.textColor = .darkGray
        status.numberOfLines = 0
        retry.configuration = .filled()
        retry.setTitle("重新打开 Float", for: .normal)
        retry.addTarget(self, action: #selector(start), for: .touchUpInside)
        panel.axis = .vertical
        panel.spacing = 22
        panel.alignment = .center
        panel.addArrangedSubview(status)
        panel.addArrangedSubview(retry)
        panel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        NSLayoutConstraint.activate([
            panel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            panel.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            panel.widthAnchor.constraint(equalTo: view.safeAreaLayoutGuide.widthAnchor, multiplier: 0.8)
        ])
        try? FileManager.default.removeItem(at: transferDirectory)
        start()
    }

    @objc private func start() {
        panel.isHidden = false
        status.text = "正在打开 Float…"
        retry.isHidden = true
        web.load(URLRequest(url: home, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 45))
    }

    private func interrupted(_ error: Error? = nil) {
        if let error = error, (error as NSError).code == NSURLErrorCancelled { return }
        status.text = error == nil ? "页面已中断。重新打开后，请先核对上一条消息。" : "暂时无法连接 Float，请检查网络后重试。"
        panel.isHidden = false
        retry.isHidden = false
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { interrupted() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { interrupted(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { interrupted(error) }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { panel.isHidden = true }

    private func trusted(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == home.host && (url.port ?? 443) == 443 && url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if let target = action.targetFrame, !target.isMainFrame { decisionHandler(.allow); return }
        if action.shouldPerformDownload && (trusted(url) || url.absoluteString.hasPrefix("blob:" + home.absoluteString)) {
            decisionHandler(.download)
        } else if trusted(url) {
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                webView.load(action.request)
            } else { decisionHandler(.allow) }
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated && ["https", "http"].contains(url.scheme ?? "") && presentedViewController == nil {
                present(SFSafariViewController(url: url), animated: true)
            }
        }
    }

    private func dialog(_ text: String, prompt: String? = nil, cancel: Bool = true, complete: @escaping (Bool, String?) -> Void) {
        guard presentedViewController == nil else { complete(false, nil); return }
        let alert = UIAlertController(title: "Float", message: text, preferredStyle: .alert)
        if let prompt = prompt { alert.addTextField { $0.text = prompt } }
        if cancel { alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in complete(false, nil) }) }
        alert.addAction(UIAlertAction(title: "确定", style: .default) { [weak alert] _ in complete(true, alert?.textFields?.first?.text) })
        present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        dialog(message, cancel: false) { _, _ in completionHandler() }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        dialog(message) { ok, _ in completionHandler(ok) }
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        dialog(prompt, prompt: defaultText ?? "") { _, text in completionHandler(text) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !["", ".", "..", "/"].contains(name) else { completionHandler(nil); return }
        let folder = transferDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent(name)
            downloads[ObjectIdentifier(download)] = file
            completionHandler(file)
        } catch { completionHandler(nil) }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        present(share, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        dialog("导出未完成，请检查剩余空间后再试。", cancel: false) { _, _ in }
    }
}
