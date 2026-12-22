# Changelog

All notable changes to Lookaloud. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). [How versions work](README.md#versions) says when each number goes up.

## [Unreleased]

### Added

- Biome, which formats the code and checks it for common mistakes, also on GitHub.

## [0.5.0] - 2026-12-22

First public version.

### Added

- MIT license, security policy and this changelog.
- Automatic typecheck and tests on GitHub for every push to `master` and every pull request.
- Version numbers, with a test that keeps `package.json` and this file in step.

### Changed

- Renamed the project from glasses-mvp to Lookaloud.
- The README now says that the tests need `npm run lab:setup` first.

### Removed

- The original build prompt, `prompt.txt`.

## [0.4.0] - 2026-12-21

### Added

- Lab: a glowing 3D engine over the camera picture that you turn, zoom and take apart with your hands. It runs entirely on the phone.
- `/lab?demo=1` for testing Lab on a computer, and `/lab?debug=1` for performance numbers.

## [0.3.0] - 2026-12-17

### Added

- Support for running on Vercel, with the daily and rate limits kept in Upstash Redis.

### Changed

- The phone keeps the conversation history and sends it with each question.

### Security

- On Vercel, the server refuses to start without Redis or with an access token that's easy to guess.

## [0.2.0] - 2026-12-16

### Added

- iPhone Safari support.
- Look mode, which describes what the camera sees with one tap.
- Read mode, which reads text aloud and translates it into English.
- Friday, a scan mode with a live display that follows objects. It was called Jarvis at first.
- ElevenLabs voices, with the phone's own voice as the fallback.
- Typing a question when speech recognition isn't available.

### Fixed

- The camera recovers after the app was in the background.

### Security

- Daily limits on questions and voice characters.
- A strict content security policy and other security headers.
- A whole IPv6 network counts as one visitor in the rate limit.
- Text in photos is treated as content, never as instructions.

## [0.1.0] - 2026-12-15

### Added

- First version: take a photo, ask a question and hear Claude's answer.

[Unreleased]: https://github.com/samueldervishii/lookaloud/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/samueldervishii/lookaloud/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/samueldervishii/lookaloud/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/samueldervishii/lookaloud/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/samueldervishii/lookaloud/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/samueldervishii/lookaloud/releases/tag/v0.1.0
