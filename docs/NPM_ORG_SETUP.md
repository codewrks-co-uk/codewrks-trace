# Setting up the `@codewrks` npm organisation (owner guide, browser only)

Needed once, before `@codewrks/trace` can be published. Nothing here has been done on your behalf.

Findings (23 Dec 2026): the package name `@codewrks/trace` is unused (npm returns 404) and the scope `@codewrks` is **not registered** to anyone. This machine is not logged in to npm.

## Steps

1. **Account.** Go to https://www.npmjs.com/signup (or sign in). Use a CODEWRKS address such as info@codewrks.co.uk and verify the email.
2. **Two-factor authentication.** Profile picture → *Account* → *Two-Factor Authentication* → *Enable 2FA*, choose **Authorisation and publishing**, use an authenticator app, and save the recovery codes offline.
3. **Create the organisation (claims the scope).** Profile picture → *Add Organization* (https://www.npmjs.com/org/create). Name: **codewrks**. Choose the **free** plan (public packages are free). This reserves `@codewrks`.
   * If npm says the name is taken or conflicts with a user, tell me; the alternative is publishing under your username scope or a different org name, and the README commands would change.
4. **Org settings.** Organisation page → *Settings* → require 2FA for members. Add any further maintainers under *Members* (optional).
5. **Tell me when it is done.** I will then:
   * run `npm login` with you in the loop (you complete the browser/one-time-password step),
   * confirm `npm org ls codewrks` shows you as owner,
   * run a dry-run publish (`npm publish --dry-run --access public`) and show you the file list,
   * and **only then** publish after your explicit "publish" instruction.

## After publication

* Add a **trusted publisher** / provenance later if you want CI-based releases (optional hardening).
* Update the README quick start to `npx -y @codewrks/trace setup` and confirm in an empty directory.
