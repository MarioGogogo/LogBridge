// swift-tools-version: 6.0
import PackageDescription

// Paths relative to RN's build/generated/autolinking/libs/LogBridgeNative.
let package = Package(
    name: "LogBridgeNative",
    platforms: [.iOS("15.1")],
    products: [.library(name: "LogBridgeNative", targets: ["LogBridgeNative"])],
    dependencies: [
        .package(name: "ReactNative", path: "../../../../xcframeworks"),
        .package(name: "React-GeneratedCode", path: "../../../ios"),
    ],
    targets: [
        .target(
            name: "LogBridgeNative",
            dependencies: [
                .product(name: "ReactHeaders", package: "ReactNative"),
                .product(name: "ReactNativeHeaders", package: "ReactNative"),
                .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
                .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
            ],
            path: "ios",
            publicHeadersPath: ".",
            cxxSettings: [.define("RCT_NEW_ARCH_ENABLED", to: "1")]
        )
    ],
    cxxLanguageStandard: .cxx20
)
