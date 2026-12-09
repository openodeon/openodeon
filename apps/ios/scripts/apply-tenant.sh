#!/bin/sh
# The tenant seam: builds this app for one tenant without editing tracked files.
# XcodeGen runs it before and after it generates the project (project.yml, preGenCommand and
# postGenCommand), so `xcodegen generate` and scripts/test.sh pick it up by themselves.
#
#   ODEON_TENANT_DIR=<dir> xcodegen generate      the app of the tenant in <dir>
#   xcodegen generate                             today's app: com.openodeon.app with Bundle/
#
#   scripts/apply-tenant.sh            before generating: writes .tenant/ (gitignored)
#   scripts/apply-tenant.sh --plist    after generating: puts the tenant's name, URL scheme (none
#                                      without one), link hosts and path (OdeonLinkHosts,
#                                      OdeonLinkPath), App Store id (OdeonAppStoreID, when it has
#                                      one), shell release (OdeonShellVersion) and launch screen
#                                      (the storyboard below and OdeonLaunchBackground)
#                                      in the generated
#                                      Sources/Info.plist, and the location prompt's text in it and
#                                      in openodeon Go's, and the camera prompt's in openodeon
#                                      Go's and openodeon Scan's
#
# The location prompt (NSLocationWhenInUseUsageDescription, shown when someone presses the map's
# locate button) is the `app.map.locationUsage` string of Resources/Localizable.xcstrings:
# English in both Info.plists, every locale in .tenant/Resources/ and .go/Resources/
# (<locale>.lproj/InfoPlist.strings, which also holds a tenant's name under its icon).
# The camera prompt (NSCameraUsageDescription) is `app.go.cameraUsage` for openodeon Go and
# `app.scan.camera.why` for openodeon Scan, the same way: English in their Info.plists, every
# locale in .go/Resources/ and .scan/Resources/.
#
# A tenant directory (written by the build agent, apps/build-agent/src/tenant.ts):
#   tenant.json   { appId, displayName: { locale: name }, defaultLocale, version, buildNumber,
#                   urlScheme, splashColor, push?, linkHosts?, linkPath?, appStoreId?,
#                   shellVersion? }
#                 push: false leaves out the push entitlement (absent: the app gets it)
#                 linkHosts: the hostnames whose https app links open the app, the
#                 canonical one first; linkPath: their path, `/app` or `/app/<eventId>`, required
#                 with a host
#                 appStoreId: the app's numeric id in App Store Connect, where the update prompts
#                 send people (UpdateGate.storeURL); without it the app asks the App Store
#   icon.png      optional, square, 1024 pixels: the app icon
#   splash.png    optional: the launch image, drawn inside a centred square of 136 points on
#                 splashColor, else on the background of the bundled app's theme
#   bundle/       the bundled content (scripts/bundle-content.sh's format)
#
# The privacy manifest (PrivacyInfo.xcprivacy) goes into .tenant/Resources/ and
# .go/Resources/, without the data types the build does not collect: product interaction (the
# usage counters) in openodeon Go and in an app whose bundled snapshot (its default locale's) has
# `app.measurement` `off`, other user content (the favorites) in openodeon Go.
#
# .tenant/ holds what project.yml reads: Tenant.xcconfig (bundle id, version, build, icon name, and
# for a tenant with push or link hosts the entitlements file, Tenant.entitlements: with push
# `aps-environment`, `development` in Debug builds and `production` in Release ones, which archives
# for TestFlight and the App Store use; with link hosts an `applinks:<host>` associated domain per
# host),
# Bundle/ (the content, copied as a folder), Resources/ (TenantAssets.xcassets when the tenant has
# an icon, LaunchScreen.storyboard when it has a launch image or background, and the localized
# InfoPlist.strings), launch-background (the launch background, when it has one) and tenant.json. Without a tenant it holds today's values, Bundle/ and an
# empty Resources/.
set -eu

ios=$(cd "$(dirname "$0")/.." && pwd)
out="$ios/.tenant"
tenant=${ODEON_TENANT_DIR:-}
strings="$ios/Resources/Localizable.xcstrings"
location_key=NSLocationWhenInUseUsageDescription
camera_key=NSCameraUsageDescription
# text <string id> <locale>: that string of the catalog in that locale.
text() { jq -r --arg s "$1" --arg l "$2" '.strings[$s].localizations[$l].stringUnit.value // empty' "$strings"; }
# prompt <plist> <key> <string id>: the English text of a system prompt in a generated Info.plist.
prompt() {
  [ -f "$1" ] || return 0
  # plutil, as PlistBuddy reads quotes (an apostrophe) in the value.
  plutil -replace "$2" -string "$(text "$3" en)" "$1"
}

if [ "${1:-}" = "--plist" ]; then
  prompt "$ios/Sources/Info.plist" "$location_key" app.map.locationUsage
  prompt "$ios/.go/Info.plist" "$location_key" app.map.locationUsage
  prompt "$ios/.go/Info.plist" "$camera_key" app.go.cameraUsage
  prompt "$ios/.scan/Info.plist" "$camera_key" app.scan.camera.why
  [ -f "$out/tenant.json" ] || exit 0
  plist="$ios/Sources/Info.plist"
  # Tenant values go in with plutil, as PlistBuddy parses quotes and backslashes in its command.
  # pb writes constants only.
  pb() { /usr/libexec/PlistBuddy -c "$1" "$plist" >/dev/null; }
  name=$(jq -r '.displayName[.defaultLocale] // empty' "$out/tenant.json")
  [ -n "$name" ] && plutil -replace CFBundleDisplayName -string "$name" "$plist"
  # The tenant's URL scheme replaces the base app's `openodeon`; a tenant without one answers no
  # scheme, so it never opens another app's `openodeon://` links.
  if [ -n "$(jq -r '.urlScheme // empty' "$out/tenant.json")" ]; then
    plutil -replace CFBundleURLTypes -json \
      "$(jq -c '[{ CFBundleURLName: .appId, CFBundleURLSchemes: [.urlScheme] }]' "$out/tenant.json")" \
      "$plist"
  else
    plutil -remove CFBundleURLTypes "$plist" 2>/dev/null || true
  fi
  # App links: the hosts and the path AppLink reads (WebLinks.main).
  if [ "$(jq '.linkHosts // [] | length' "$out/tenant.json")" -gt 0 ]; then
    plutil -replace OdeonLinkHosts -json "$(jq -c .linkHosts "$out/tenant.json")" "$plist"
    plutil -replace OdeonLinkPath -string "$(jq -r .linkPath "$out/tenant.json")" "$plist"
  fi
  # The App Store page the update prompts open (UpdateGate.storeURL).
  store_id=$(jq -r '.appStoreId // empty' "$out/tenant.json")
  if [ -n "$store_id" ]; then
    echo "$store_id" | grep -Eq '^[0-9]+$' || { echo "apply-tenant: appStoreId is not a number" >&2; exit 1; }
    plutil -replace OdeonAppStoreID -string "$store_id" "$plist"
  fi
  # The openodeon release the shell is built from, which the app names in X-Odeon-Client.
  shell=$(jq -r '.shellVersion // empty' "$out/tenant.json")
  if [ -n "$shell" ]; then
    echo "$shell" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' || { echo "apply-tenant: bad shellVersion" >&2; exit 1; }
    plutil -replace OdeonShellVersion -string "$shell" "$plist"
  fi
  # The launch screen: the storyboard written below, and its background for the app's own
  # drawing of it (BuiltLaunchScreen).
  if [ -f "$out/Resources/LaunchScreen.storyboard" ]; then
    plutil -remove UILaunchScreen "$plist"
    plutil -replace UILaunchStoryboardName -string LaunchScreen "$plist"
    [ -s "$out/launch-background" ] &&
      plutil -replace OdeonLaunchBackground -string "$(cat "$out/launch-background")" "$plist"
  fi
  exit 0
fi

rm -rf "$out" "$ios/.go/Resources" "$ios/.scan/Resources"
mkdir -p "$out/Resources" "$ios/.go/Resources" "$ios/.scan/Resources"
assets="$out/Resources/TenantAssets.xcassets"

# privacy <dir>: the privacy manifest in <dir>; not_collected <dir> <type>: without that collected
# data type (the name after NSPrivacyCollectedDataType).
privacy() { cp "$ios/PrivacyInfo.xcprivacy" "$1/PrivacyInfo.xcprivacy"; }
not_collected() {
  kept=$(plutil -extract NSPrivacyCollectedDataTypes json -o - "$1/PrivacyInfo.xcprivacy" |
    jq -c --arg t "NSPrivacyCollectedDataType$2" 'map(select(.NSPrivacyCollectedDataType != $t))')
  plutil -replace NSPrivacyCollectedDataTypes -json "$kept" "$1/PrivacyInfo.xcprivacy"
}
privacy "$out/Resources"
privacy "$ios/.go/Resources"
not_collected "$ios/.go/Resources" ProductInteraction
not_collected "$ios/.go/Resources" OtherUserContent

# The system prompts in every locale of the catalog: the location prompt for the app and for
# openodeon Go, the camera prompt for openodeon Go and for openodeon Scan.
# localized <dir> <key> <string id>: adds the prompt to <dir>'s InfoPlist.strings.
localized() {
  for locale in $(jq -r --arg s "$3" '.strings[$s].localizations // {} | keys[]' "$strings"); do
    mkdir -p "$1/$locale.lproj"
    text "$3" "$locale" | jq -Rr --arg k "$2" '"\"" + $k + "\" = " + tojson + ";"' \
      >> "$1/$locale.lproj/InfoPlist.strings"
  done
}
localized "$out/Resources" "$location_key" app.map.locationUsage
localized "$ios/.go/Resources" "$location_key" app.map.locationUsage
localized "$ios/.go/Resources" "$camera_key" app.go.cameraUsage
localized "$ios/.scan/Resources" "$camera_key" app.scan.camera.why

if [ -z "$tenant" ]; then
  # Today's app. Version and build stay those of project.yml.
  printf '%s\n' "// Generated by scripts/apply-tenant.sh: the default app." \
    "PRODUCT_BUNDLE_IDENTIFIER = com.openodeon.app" > "$out/Tenant.xcconfig"
  cp -R "$ios/Bundle" "$out/Bundle"
  exit 0
fi
measurement() {
  jq -r '.app.measurement // empty' "$out/Bundle/$(jq -r .defaultLocale "$out/Bundle/manifest.json")/snapshot.json"
}

tenant=$(cd "$tenant" && pwd)
json="$tenant/tenant.json"
[ -f "$json" ] || { echo "apply-tenant: $json is missing" >&2; exit 1; }
[ -f "$tenant/bundle/manifest.json" ] || {
  echo "apply-tenant: $tenant/bundle/manifest.json is missing" >&2
  exit 1
}
field() { jq -r "$1 // empty" "$json"; }
app_id=$(field .appId)
version=$(field .version)
build=$(field .buildNumber)
echo "$app_id" | grep -Eq '^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' || {
  echo "apply-tenant: appId is not a bundle id" >&2
  exit 1
}
echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "apply-tenant: bad version" >&2; exit 1; }
echo "$build" | grep -Eq '^[0-9]+$' || { echo "apply-tenant: bad buildNumber" >&2; exit 1; }

{
  echo "// Generated by scripts/apply-tenant.sh from $tenant."
  echo "PRODUCT_BUNDLE_IDENTIFIER = $app_id"
  echo "MARKETING_VERSION = $version"
  echo "CURRENT_PROJECT_VERSION = $build"
} > "$out/Tenant.xcconfig"
cp "$json" "$out/tenant.json"
cp -R "$tenant/bundle" "$out/Bundle"
if [ "$(measurement)" = off ]; then
  not_collected "$out/Resources" ProductInteraction
fi

# The entitlements. Push: `aps-environment` is what lets APNs hand the app a token. App
# links: an `applinks:` associated domain per link host, which iOS checks against the
# host's apple-app-site-association before it opens the app from a link. The default app has
# neither, so it builds and tests without a team.
push=$(jq -r '.push != false' "$json")
hosts=$(jq -r '.linkHosts // [] | .[]' "$json")
jq -e '.linkHosts // [] | all(type == "string" and test("^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$"))' \
  "$json" >/dev/null || { echo "apply-tenant: linkHosts must be hostnames" >&2; exit 1; }
if [ -n "$hosts" ]; then
  jq -e '.linkPath | type == "string" and test("^(/[A-Za-z0-9._~-]+)+$")' "$json" >/dev/null || {
    echo "apply-tenant: linkPath must be an absolute path without a trailing slash" >&2
    exit 1
  }
fi
if [ "$push" = true ] || [ -n "$hosts" ]; then
  {
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
      '<plist version="1.0">' '<dict>'
    if [ "$push" = true ]; then
      printf '%s\n' '  <key>aps-environment</key>' '  <string>$(ODEON_APS_ENVIRONMENT)</string>'
    fi
    if [ -n "$hosts" ]; then
      printf '%s\n' '  <key>com.apple.developer.associated-domains</key>' '  <array>'
      for host in $hosts; do printf '    <string>applinks:%s</string>\n' "$host"; done
      printf '%s\n' '  </array>'
    fi
    printf '%s\n' '</dict>' '</plist>'
  } > "$out/Tenant.entitlements"
  echo "CODE_SIGN_ENTITLEMENTS = .tenant/Tenant.entitlements" >> "$out/Tenant.xcconfig"
  if [ "$push" = true ]; then
    {
      echo "ODEON_APS_ENVIRONMENT = development"
      echo "ODEON_APS_ENVIRONMENT[config=Release] = production"
    } >> "$out/Tenant.xcconfig"
  fi
fi

# An asset catalog only with an icon: XcodeGen names `AppIcon` as the app icon of a target that has
# a catalog, so a catalog without one fails to compile. The launch image and colour need the icon.
if [ -f "$tenant/icon.png" ]; then
  mkdir -p "$assets/AppIcon.appiconset"
  printf '{ "info": { "author": "xcode", "version": 1 } }\n' > "$assets/Contents.json"
  cp "$tenant/icon.png" "$assets/AppIcon.appiconset/icon.png"
  printf '%s\n' '{ "images": [ { "filename": "icon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024" } ],' \
    '  "info": { "author": "xcode", "version": 1 } }' > "$assets/AppIcon.appiconset/Contents.json"
  echo "ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon" >> "$out/Tenant.xcconfig"
fi
if [ -f "$tenant/splash.png" ] && [ -d "$assets" ]; then
  mkdir -p "$assets/Splash.imageset"
  cp "$tenant/splash.png" "$assets/Splash.imageset/splash.png"
  printf '%s\n' '{ "images": [ { "filename": "splash.png", "idiom": "universal" } ],' \
    '  "info": { "author": "xcode", "version": 1 } }' > "$assets/Splash.imageset/Contents.json"
fi
# The launch background: the tenant's, else the background of the bundled app's theme.
color=$(field .splashColor)
[ -n "$color" ] ||
  color=$(jq -r '.app.theme.colors.background // empty' "$tenant/bundle/$(field .defaultLocale)/snapshot.json" 2>/dev/null || true)
echo "$color" | grep -Eq '^#[0-9A-Fa-f]{6}$' || color=
# The system's launch screen, for a tenant with a launch image or a launch background: the image
# inside a centred square of 136 points, on the background, as the app draws it once it
# runs (Sources/UI/LaunchScreen.swift). The background is written as sRGB components, and kept in
# .tenant/launch-background for the Info.plist (OdeonLaunchBackground).
if [ -n "$color" ] || [ -d "$assets/Splash.imageset" ]; then
  if [ -n "$color" ]; then
    printf '%s' "$color" > "$out/launch-background"
    hex=$(echo "$color" | tr -d '#')
    # channel <first character>: that byte of the colour as a share of 255.
    channel() { awk -v n="$(printf '%d' "0x$(echo "$hex" | cut -c"$1"-"$(($1 + 1))")")" 'BEGIN { printf "%.6f", n / 255 }'; }
    background="<color key=\"backgroundColor\" red=\"$(channel 1)\" green=\"$(channel 3)\" blue=\"$(channel 5)\" alpha=\"1\" colorSpace=\"custom\" customColorSpace=\"sRGB\"/>"
    system=
  else
    background='<color key="backgroundColor" systemColor="systemBackgroundColor"/>'
    system='<systemColor name="systemBackgroundColor"><color white="1" alpha="1" colorSpace="custom" customColorSpace="genericGamma22GrayColorSpace"/></systemColor>'
  fi
  if [ -d "$assets/Splash.imageset" ]; then
    image='<subviews>
                            <imageView userInteractionEnabled="NO" contentMode="scaleAspectFit" image="Splash" translatesAutoresizingMaskIntoConstraints="NO" id="odn-im-001">
                                <rect key="frame" x="133" y="369" width="136" height="136"/>
                                <constraints>
                                    <constraint firstAttribute="width" constant="136" id="odn-c1-001"/>
                                    <constraint firstAttribute="height" constant="136" id="odn-c4-001"/>
                                </constraints>
                            </imageView>
                        </subviews>'
    constraints='<constraints>
                            <constraint firstItem="odn-im-001" firstAttribute="centerX" secondItem="odn-vw-001" secondAttribute="centerX" id="odn-c2-001"/>
                            <constraint firstItem="odn-im-001" firstAttribute="centerY" secondItem="odn-vw-001" secondAttribute="centerY" id="odn-c3-001"/>
                        </constraints>'
    resource='<image name="Splash" width="1024" height="1024"/>'
  else
    image= constraints= resource=
  fi
  cat > "$out/Resources/LaunchScreen.storyboard" <<STORYBOARD
<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="23504" targetRuntime="iOS.CocoaTouch" propertyAccessControl="none" useAutolayout="YES" launchScreen="YES" useTraitCollections="YES" colorMatched="YES" initialViewController="odn-vc-001">
    <dependencies>
        <plugIn identifier="com.apple.InterfaceBuilder.IBCocoaTouchPlugin" version="23506"/>
        <capability name="System colors in document resources" minToolsVersion="11.0"/>
        <capability name="documents saved in the Xcode 8 format" minToolsVersion="8.0"/>
    </dependencies>
    <scenes>
        <scene sceneID="odn-sc-001">
            <objects>
                <viewController id="odn-vc-001" sceneMemberID="viewController">
                    <view key="view" contentMode="scaleToFill" id="odn-vw-001">
                        <rect key="frame" x="0.0" y="0.0" width="402" height="874"/>
                        <autoresizingMask key="autoresizingMask" widthSizable="YES" heightSizable="YES"/>
                        $image
                        $background
                        $constraints
                    </view>
                </viewController>
                <placeholder placeholderIdentifier="IBFirstResponder" id="odn-fr-001" userLabel="First Responder" sceneMemberID="firstResponder"/>
            </objects>
            <point key="canvasLocation" x="0.0" y="0.0"/>
        </scene>
    </scenes>
    <resources>
        $resource
        $system
    </resources>
</document>
STORYBOARD
fi
# The name under the icon in each locale, beside the location prompt.
for locale in $(jq -r '.displayName | keys[]' "$json"); do
  mkdir -p "$out/Resources/$locale.lproj"
  jq -r --arg l "$locale" '"\"CFBundleDisplayName\" = " + (.displayName[$l] | tojson) + ";"' "$json" \
    >> "$out/Resources/$locale.lproj/InfoPlist.strings"
done
echo "apply-tenant: $app_id $version ($build) from $tenant" >&2
