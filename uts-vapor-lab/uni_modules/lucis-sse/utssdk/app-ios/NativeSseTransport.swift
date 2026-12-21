import Foundation
import Network
import DCloudUTSFoundation

/**
 * lucis-sse iOS 原生流式传输。
 *
 * 使用 URLSessionDataDelegate 实现真正的分块回调（不能用 URLSession.shared，
 * 否则不会触发 delegate）。delegateQueue 使用 .main，回调天然在主线程。
 * Swift 提供能力、UTS 调用 Swift；回调通过 UTS 传入的闭包返回。
 */
@objc(LucisSseNativeTransport)
public class LucisSseNativeTransport: NSObject {
    private var session: URLSession?
    private var task: URLSessionDataTask?

    // 回调闭包（由 UTS 侧提供）
    private var onOpen: ((_ statusCode: Int, _ headersJson: String) -> Void)?
    private var onBytes: ((_ bytes: [NSNumber]) -> Void)?
    private var onEnded: (() -> Void)?
    private var onError: ((_ message: String) -> Void)?

    public override init() {
        super.init()
    }

    /// 发起流式请求。headerList 为请求头字典；回调全部在主线程触发。
    public func start(
        url: String,
        method: String,
        headerList: [String: String],
        body: String,
        connectTimeoutMs: Double,
        open: @escaping (_ statusCode: Int, _ headersJson: String) -> Void,
        bytes: @escaping (_ data: [NSNumber]) -> Void,
        ended: @escaping () -> Void,
        error: @escaping (_ message: String) -> Void
    ) {
        self.onOpen = open
        self.onBytes = bytes
        self.onEnded = ended
        self.onError = error

        guard let u = URL(string: url) else {
            error("invalid url: \(url)")
            return
        }
        var request = URLRequest(url: u)
        request.httpMethod = method
        request.timeoutInterval = connectTimeoutMs > 0 ? connectTimeoutMs / 1000.0 : 30.0
        for (key, value) in headerList {
            request.setValue(value, forHTTPHeaderField: key)
        }
        if !body.isEmpty {
            request.httpBody = body.data(using: .utf8)
        }

        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = request.timeoutInterval
        config.timeoutIntervalForResource = 0
        // delegateQueue = .main 保证回调回到主线程
        session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
        task = session?.dataTask(with: request)
        task?.resume()
    }

    public func cancel() {
        task?.cancel()
        session?.invalidateAndCancel()
        session = nil
        task = nil
    }
}

extension LucisSseNativeTransport: URLSessionDataDelegate {
    public func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        completionHandler(.allow)
        if let http = response as? HTTPURLResponse {
            var items: [String] = []
            for (key, value) in http.allHeaderFields {
                let escapedKey = "\(key)".replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                let escapedValue = "\(value)".replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
                items.append("{\"name\":\"\(escapedKey)\",\"value\":\"\(escapedValue)\"}")
            }
            onOpen?(http.statusCode, "[" + items.joined(separator: ",") + "]")
        }
    }

    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let bytes = data.map { NSNumber(value: $0) }
        onBytes?(bytes)
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let e = error {
            onError?(e.localizedDescription)
        } else {
            onEnded?()
        }
    }
}

/**
 * lucis-sse iOS 网络状态监听（Network framework）。
 *
 * iOS 的 uni.onNetworkStatusChange 在 UTS 插件（DCloudUTSExtAPI）中不可用，
 * 因此使用 NWPathMonitor 在原生层实现，回调 `(isConnected, networkType)` 给 UTS。
 */
@objc(LucisSseNetworkMonitor)
public class LucisSseNetworkMonitor: NSObject {
    private var monitor: NWPathMonitor?
    private var onChange: ((_ isConnected: Bool, _ networkType: String) -> Void)?

    public override init() {
        super.init()
    }

    public func start(onChange: @escaping (_ isConnected: Bool, _ networkType: String) -> Void) {
        self.onChange = onChange
        let m = NWPathMonitor()
        m.pathUpdateHandler = { [weak self] path in
            var networkType = "unknown"
            if path.status == .satisfied {
                for interface in path.availableInterfaces {
                    switch interface.type {
                    case .wifi:
                        networkType = "wifi"
                    case .cellular:
                        networkType = "cellular"
                    case .wiredEthernet:
                        networkType = "ethernet"
                    default:
                        break
                    }
                }
            }
            self?.onChange?(path.status == .satisfied, networkType)
        }
        m.start(queue: .main)
        monitor = m
    }

    public func stop() {
        monitor?.cancel()
        monitor = nil
    }
}
