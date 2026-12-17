import Foundation
import Security

enum MasterKeyError: Error {
  case accessDenied(OSStatus)
  case invalidKeyLength(Int)
  case randomFailed(OSStatus)
  case keychainError(OSStatus)
}

/// Master key for the credential store, kept in the app's own Keychain item (no `security` CLI).
enum MasterKey {
  /// The smoke test points this at a throwaway item so a freshly signed build never prompts.
  private static var service: String {
    #if FERRY_ENABLE_DEV_HOOKS
    let env = ProcessInfo.processInfo.environment
    if env["FERRY_SELFTEST"] != nil, let custom = env["FERRY_KEYCHAIN_SERVICE"], !custom.isEmpty { return custom }
    #endif
    return "js.ferry.app"
  }
  private static let account = "master-key"

  private static func decodeMatchingResult(status: OSStatus, out: CFTypeRef?) -> Result<Data, MasterKeyError> {
    switch status {
    case errSecSuccess:
      guard let data = out as? Data else { return .failure(.invalidKeyLength(0)) }
      guard data.count == 32 else { return .failure(.invalidKeyLength(data.count)) }
      return .success(data)
    case errSecAuthFailed, errSecUserCanceled, errSecInteractionNotAllowed:
      return .failure(.accessDenied(status))
    default:
      return .failure(.keychainError(status))
    }
  }

  static func load() -> Result<Data, MasterKeyError> {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true
    ]
    var out: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &out)
    if status != errSecItemNotFound {
      return decodeMatchingResult(status: status, out: out)
    }
    var key = Data(count: 32)
    let randomStatus = key.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }
    guard randomStatus == errSecSuccess else { return .failure(.randomFailed(randomStatus)) }
    let add: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrLabel as String: "Ferry Credential Vault Key",
      kSecValueData as String: key
    ]
    let addStatus = SecItemAdd(add as CFDictionary, nil)
    if addStatus == errSecSuccess {
      return .success(key)
    }
    if addStatus == errSecDuplicateItem {
      var retryOut: CFTypeRef?
      let retryStatus = SecItemCopyMatching(query as CFDictionary, &retryOut)
      return decodeMatchingResult(status: retryStatus, out: retryOut)
    }
    if addStatus == errSecAuthFailed || addStatus == errSecUserCanceled || addStatus == errSecInteractionNotAllowed {
      return .failure(.accessDenied(addStatus))
    }
    return .failure(.keychainError(addStatus))
  }
}
