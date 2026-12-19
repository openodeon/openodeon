# Getting an event's app through store review

An organizer publishes their app from their own Apple Developer and Google Play accounts. Both stores require that for an app built from a template (App Store Review Guideline 4.2.6, Play's spam policy on apps made with a wizard service). The build agent uploads the binary and nothing else, so the organizer fills in the rest in App Store Connect and the Play Console before the first store build.

The store build submits the binary for review as soon as it is uploaded. A build the store already has, in TestFlight or on the Play testing track, is sent for review as it is instead (`POST /v1/builds/{id}/promote`): nothing is built again, and the same build number goes to review. A listing that is not complete by then fails the submission either way.

## Before the first store build

Do this once per app, in App Store Connect and in the Play Console.

1. Create the app with the bundle id and the application id entered in the admin.
2. Write the listing. It needs a name, a description, screenshots taken from this event's app, a support address and a category.
3. Publish a privacy policy on the event's website and give its address in both listings. It has to say what the next section lists.
4. Link that policy from inside the app. The app has no privacy link of its own, which is not built. Add a link to the policy as an entry of the More tab, or on a page the app shows.
5. Say where the source code is. The listing must name `https://github.com/openodeon/openodeon`, as LICENSE-APP-STORE asks. The app says it too, under Settings, About.
6. Answer the privacy questions as the next section says.
7. Answer the age rating questions for your own content. Alcohol or tobacco sponsors and sessions with a minimum age change the answers.
8. On Play, set the target audience to adults or to 13 and over. The app is not built for children.
9. On Play, upload the first build by hand. The Play API refuses the first release of a new app. In the admin, under Builds, the Android steps make a signed `.aab` to download for it; it needs the upload keystore and no Play service account. Once it is on the testing track and the Play service account is stored, that build can be sent for review like any other the store has.

## What the app collects

These are the answers for App Privacy on the App Store and for Data safety on Play. The iOS build carries the same list in its privacy manifest.

| What | When | Tied to the install | Purpose |
| --- | --- | --- | --- |
| The install's id and its push token | every install, at first launch | yes | App functionality |
| Favorites | when a person marks one | yes | App functionality |
| Email address | when a person verifies one to find their tickets | yes | App functionality |
| Orders and tickets the install claimed | when a person saves a ticket to the app | yes | App functionality |
| Usage counters (screens opened, taps on partners and tickets) | unless the app's measurement is `off`, or the person declined | no, the server keeps sums only | Analytics |

The app sends nothing to advertisers and uses no advertising id, so the answer to tracking is no. The position on the map never leaves the phone, so location is not collected. Everything travels over HTTPS.

Play asks whether users can request that their data be deleted. The answer is no: the app has no accounts, so there is nothing a person signs in to and nothing to delete on request.

A form in the app is a page of the event's website. What it asks for is collected too. Add each kind of data your forms ask for, such as a name or a phone number.

On Play, an Android build with push includes Firebase Cloud Messaging. Declare the push token under "Device or other IDs".

## Ads

Play asks whether the app contains ads. The app has no ad SDK and shows nothing from an ad network. A promo or the sponsors block shows an image the organizer chose, for a partner of the event. Play's help says the declaration covers ads from ad SDKs and display, native and banner ads, and that it is not meant for other commercial content such as paid product placement. An event's own sponsors are that kind of content, so the answer is "No".

Google can check the answer and put the "Contains ads" label on the listing itself. That changes the label and nothing else.

## Tickets

The app opens the event's checkout in the system browser and the buyer pays through Stripe. Both stores allow that for admission to an event in person (App Store Review Guideline 3.1.3(e), Play's payments policy). They do not allow it for digital goods. Do not sell access to an online stream, a recording or anything else used inside the app through the checkout.

Keep the sale out of test mode during the review. In test mode the app shows a note about test cards, and a reviewer who opens the checkout reads it.

## Notes for the reviewer

The app needs no account, so a reviewer can use all of it. Say so in the review notes, and add:

- that the app is the official app of your event, published by its organizer,
- that tickets are admission to an event in person and are paid on the web,
- where a notification comes from, if the reviewer should see one. The app asks for the permission after a first favorite.

Keep content in the app during the review. A reviewer who finds an empty schedule because the event is months away can reject the app as unfinished.

## After the review

Turn on "Listed on the App Store" and "Listed on Google Play" in the admin once anyone can find the app. The app's link then offers it to people who do not have it.
