// swift-tools-version:5.9
// Wraps the XCFramework and the generated Swift bindings as one library. Run
// scripts/build-xcframework.sh first; both inputs live in build/ and are not committed.
import PackageDescription

let package = Package(
    name: "OpenodeonCore",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "OpenodeonCore", targets: ["OpenodeonCore"]),
    ],
    targets: [
        .binaryTarget(name: "OpenodeonCoreFFI", path: "build/OpenodeonCoreFFI.xcframework"),
        .target(name: "OpenodeonCore", dependencies: ["OpenodeonCoreFFI"], path: "build/swift"),
        .testTarget(name: "OpenodeonCoreTests", dependencies: ["OpenodeonCore"], path: "tests/swift"),
    ]
)
