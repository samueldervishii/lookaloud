# Security

## Report a problem

Please don't open a public issue for a security problem. Open the repository's **Security** tab on GitHub and choose **Report a vulnerability**, which only the maintainer can see. Say what an attacker could do and how to reproduce it.

This is a hobby project, so there's no guaranteed response time. Only the latest version on `master` gets fixes.

## What counts

Especially useful to know about:

- getting past the access token, the rate limit or the daily limits
- reaching the API keys or the access token
- photos, questions or answers being stored or logged by the server, or sent anywhere the README doesn't mention
- running a script on the page

Everyone with the access token shares one daily limit. That's by design: the app is made for one person or a small group.

## If you run it yourself

Your server uses your own API keys, so someone who gets in can spend your money. Use a long random `ACCESS_TOKEN`, set spending limits at Anthropic and ElevenLabs, and never commit `.env`. The README's [Security section](README.md#security) explains what is sent where. If a key leaks, revoke it with the provider first, then make a new one.
