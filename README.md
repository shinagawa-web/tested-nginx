# tested-nginx

How nginx behaves, checked by running real nginx.

**Status: work in progress.** Nothing here is ready to use yet.

## What this will be

The first part is a table of nginx directives by nginx version. For each directive it shows what a client sees on each version from 1.18 to 1.31, and where that changed. Every cell links to the test that was run on that version of nginx to show it.

The data is kept in one place. The site, a JSON download and the `twinx upgrade-diff` command are all made from it.

## How it is checked

Each record is a configuration snippet, a request and an nginx version, with the response that real nginx gave. The tests run on official nginx builds, one container per version.

## Related

- [twinx](https://github.com/shinagawa-web/twinx), a reverse proxy in Rust that behaves the same as nginx. Its test harness runs real nginx next to it.
