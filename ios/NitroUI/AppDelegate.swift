import Foundation
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import UIKit

@main
final class AppDelegate: NitroUIAppDelegate {
  override var runtimeModules: [RuntimeModule] {
    return .app + .installed
  }

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    #if DEBUG
    // An over-the-air dev build embeds its dev server URL (DEV_SERVER_URL build setting).
    // Seed the launcher's remembered server so a normal Home Screen launch opens it directly.
    if let value = Bundle.main.object(forInfoDictionaryKey: "DevServerURL") as? String,
       value.isEmpty == false,
       let url = URL(string: value),
       let scheme = url.scheme?.lowercased(),
       (scheme == "http" || scheme == "https"),
       url.host != nil {
      UserDefaults.standard.set(value, forKey: "NitroUIDev.lastServerURL")
    }
    #endif
    registerDevLoader()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
