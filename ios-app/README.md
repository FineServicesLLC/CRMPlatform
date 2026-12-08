# Pipeline HQ for iPhone

A small native shell (Capacitor) that opens the live Pipeline HQ site, so the
app can be installed through TestFlight and the App Store. Everything the app
shows comes from the site: publishing the site updates the app, with no new
build.

## Building

Building needs a Mac. The "iPhone app to TestFlight" workflow in
`.github/workflows/ios-testflight.yml` does it on a GitHub-hosted Mac and
uploads the build to TestFlight. Start it by hand from the Actions tab.

It needs three repository secrets and one variable, all from the Apple
Developer account that owns the app. None of them belong in this repository.

| Name | Kind | What it is |
| --- | --- | --- |
| `APPLE_TEAM_ID` | variable | The 10 character Team ID |
| `ASC_KEY_ID` | secret | App Store Connect API key ID |
| `ASC_ISSUER_ID` | secret | App Store Connect API issuer ID |
| `ASC_KEY_P8` | secret | The contents of the `.p8` key file |

The API key needs the Admin role, because Xcode creates the signing
certificate and profile with it.

The app record with bundle ID `com.fineservicesllc.pipelinehq` must exist in
App Store Connect before the first upload.
