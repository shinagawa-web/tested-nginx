import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/config'
import { changes } from '../src/data'
import { parse } from '../src/engine-node'
import { matches } from '../src/match'

const errorPages = (code: string, around: (line: string) => string) => {
  const each = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([name, line]) => [name, around(line)]))
  return {
    match: each({
      'the only code': `error_page ${code} /x;`,
      'code first': `error_page ${code} 403 404 /x;`,
      'code in the middle': `error_page 403 ${code} 404 /x;`,
      'code last before the URI': `error_page 403 ${code} /x;`,
      'code last before =200': `error_page 403 ${code} =200 /x;`,
      'code last before =': `error_page 403 ${code} = @x;`,
      'code in the first of two error_page lines': `error_page 403 ${code} /x; error_page 404 /y;`,
      'code in the second of two error_page lines': `error_page 404 /y; error_page 403 ${code} /x;`,
    }),
    not: each({
      'code only as the response code': `error_page 404 =${code} /x;`,
      'code only in the URI': `error_page 404 /${code};`,
      'code only as the whole URI': `error_page 404 ${code};`,
    }),
  }
}
const intercepted = errorPages('401', (line) => `location / { proxy_pass http://b; proxy_intercept_errors on; ${line} }`)

const anywhere = (name: string, value: string, others: [string, string], similar: string[], around: (line: string) => string) => {
  const line = (...args: string[]) => around(`${name} ${args.join(' ')};`)
  const [a, b] = others
  return {
    match: {
      'the only value': line(value),
      'value first': line(value, a, b),
      'value in the middle': line(a, value, b),
      'value last': line(a, b, value),
    },
    not: {
      'only other values': line(a, b),
      ...Object.fromEntries(similar.map((s) => [`similar value ${s}`, line(a, s, b)])),
    },
  }
}
const anyCase = (name: string, value: string, others: [string, string], similar: string[], around: (line: string) => string) => {
  const { match, not } = anywhere(name, value, others, similar, around)
  const [a, b] = others
  return {
    match: {
      ...match,
      'value in lower case': around(`${name} ${a} ${value.toLowerCase()} ${b};`),
      'value in upper case': around(`${name} ${a} ${value.toUpperCase()} ${b};`),
    },
    not,
  }
}
const inLocation = (line: string) => `location / { ${line} }`

type Cases = { match: Record<string, string>; not: Record<string, string> }

const httpProxy: Cases = {
  match: {
    'proxy_pass in http': 'http { server { listen 80; location / { proxy_pass http://b; } } }',
    'proxy_pass in http and in stream':
      'http { server { location / { proxy_pass http://b; } } } stream { server { listen 1; proxy_pass b:1; } }',
    'a lone location': 'location / { proxy_pass http://b; }',
    'a lone location with a variable': 'location / { proxy_pass $b; }',
    'a lone proxy_pass': 'proxy_pass http://b;',
    'a lone https proxy_pass': 'proxy_pass https://b;',
    'a server without http': 'server { listen 80; location / { if ($a) { proxy_pass http://b; } } }',
    'a scheme directly in a server without http': 'server { listen 80; proxy_pass http://b; }',
  },
  not: {
    'only in stream': 'stream { server { listen 1; proxy_pass b:1; } }',
    'only in stream, next to http': 'http { server { listen 80; root /a; } } stream { server { listen 1; proxy_pass b:1; } }',
    'a stream server without stream': 'upstream b { server 127.0.0.1:1; } server { listen 1; proxy_pass b; }',
    'a stream server without stream, with a variable': 'server { listen 1; proxy_pass $b; }',
  },
}

const cached = (ignored: string[], others: string[]): Cases => ({
  match: {
    'a lone proxy_cache': 'proxy_cache z;',
    'a lone location': 'location / { proxy_pass http://b; proxy_cache z; }',
    'a zone from a variable': 'location / { proxy_pass http://b; proxy_cache $z; }',
    'off in another location':
      'server { proxy_cache z; location /a { proxy_pass http://b; proxy_cache off; } location /b { proxy_pass http://b; } }',
    'turned on again in a nested location':
      'server { proxy_cache off; location / { proxy_pass http://b; location /a { proxy_pass http://b; proxy_cache z; } } }',
    'on in if': 'location / { proxy_pass http://b; proxy_cache off; if ($a) { proxy_cache z; } }',
    'on in http, with servers in an include':
      'http { proxy_cache z; include conf.d/*.conf; server { proxy_cache off; location / { proxy_pass http://b; } } }',
    'on above a server without http': 'proxy_cache z; server { location / { proxy_pass http://b; proxy_cache off; } }',
    'on in a server with locations in an include':
      'server { proxy_cache z; include l/*.conf; location / { proxy_pass http://b; proxy_cache off; } }',
    'proxy_pass in an include':
      'server { location /a { proxy_cache z; include proxy.conf; } location /b { proxy_pass http://b; proxy_cache off; } }',
    'another header ignored': `location / { proxy_pass http://b; proxy_cache z; proxy_ignore_headers ${others.join(' ')}; }`,
    ...Object.fromEntries(
      ignored.flatMap((h) => [
        [
          `${h} ignored in server, another header in the location`,
          `server { proxy_ignore_headers ${h}; location / { proxy_pass http://b; proxy_cache z; proxy_ignore_headers Vary; } }`,
        ],
        [
          `${h} ignored in server, an include in the location`,
          `server { proxy_ignore_headers ${h}; location / { proxy_pass http://b; proxy_cache z; include proxy.conf; } }`,
        ],
        [
          `${h} ignored in another location`,
          `server { proxy_cache z; location /a { proxy_pass http://b; proxy_ignore_headers ${h}; } location /b { proxy_pass http://b; } }`,
        ],
      ]),
    ),
  },
  not: {
    'off in the location': 'location / { proxy_pass http://b; proxy_cache off; }',
    'a lone proxy_cache off': 'proxy_cache off;',
    'off in every location with proxy_pass':
      'http { include mime.types; proxy_cache z; server { location / { proxy_pass http://b; proxy_cache off; } location /s { root /a; } } }',
    ...Object.fromEntries(
      ignored.flatMap((h) => [
        [
          `${h} ignored in the location`,
          `location / { proxy_pass http://b; proxy_cache z; proxy_ignore_headers Vary ${h.toLowerCase()}; }`,
        ],
        [
          `${h} ignored on the second of two lines`,
          `location / { proxy_pass http://b; proxy_cache z; proxy_ignore_headers Vary; proxy_ignore_headers ${h}; }`,
        ],
        [`${h} ignored in http`, `http { proxy_ignore_headers ${h}; server { proxy_cache z; location / { proxy_pass http://b; } } }`],
        [
          `${h} ignored, proxy_cache in server`,
          `server { listen 80; proxy_cache z; location / { proxy_pass http://b; proxy_ignore_headers ${h}; } }`,
        ],
      ]),
    ),
  },
})

const anyHttp: Cases = {
  match: {
    'a server': 'server { listen 80; }',
    'a lone directive': 'sendfile on;',
    'main directives only': 'worker_processes 1; events { }',
    'http next to stream': 'http { } stream { server { listen 1; proxy_pass b:1; } }',
    'an include next to stream': 'include sites/*.conf; stream { server { listen 1; proxy_pass b:1; } }',
    'an HTTP server next to stream': 'server { listen 80; } stream { server { listen 1; proxy_pass b:1; } }',
    'a location next to mail': 'location / { root /a; } mail { server { listen 143; } }',
    'a scheme directly in a server': 'server { listen 80; proxy_pass http://b; }',
    'an HTTP server next to a stream server': 'server { listen 1; proxy_pass b:1; } server { listen 80; root /a; }',
    'a lone upstream': 'upstream b { server 127.0.0.1:1; }',
  },
  not: {
    'only stream': 'worker_processes 1; events { } stream { server { listen 1; proxy_pass b:1; } }',
    'only mail': 'events { } mail { server { listen 143; protocol imap; } }',
    'stream and mail': 'stream { include s/*.conf; } mail { server { listen 143; } }',
    'a stream server without stream': 'upstream b { server 127.0.0.1:1; } server { listen 1; proxy_pass b; }',
    'a mail server without mail': 'server { listen 143; protocol imap; }',
  },
}

const pages413 = errorPages('413', (line) => `server { ${line} location / { proxy_pass http://b; } }`)

const cases: Record<string, Cases> = {
  'keepalive-requests-default': {
    match: {
      'set in one location only': 'http { server { listen 80; location / { root /a; } location /b { keepalive_requests 5; } } }',
      'set in one server only': 'http { server { listen 80; keepalive_requests 5; } server { listen 81; } }',
      'a server without a location / next to a location that sets it': 'server { listen 80; location /b { keepalive_requests 5; } }',
      'set in a nested location only': 'server { location / { location /b { keepalive_requests 5; } } }',
      'set in an upstream only': 'http { upstream b { server 127.0.0.1:1; keepalive_requests 5; } server { listen 80; } }',
      'http without servers': 'http { include conf.d/*.conf; }',
      'a lone directive': 'sendfile on;',
    },
    not: {
      'set in http': 'http { keepalive_requests 5; server { listen 80; location / { if ($a) { return 403; } } } }',
      'set after the server in http': 'http { server { listen 80; } keepalive_requests 5; }',
      'set in http without servers': 'http { keepalive_requests 5; }',
      'set above a server without http': 'keepalive_requests 5; server { listen 80; }',
      'set in every server': 'http { server { keepalive_requests 5; location / { limit_except GET { deny all; } } } }',
      'set in location /, which takes every request':
        'server { listen 80; location / { keepalive_requests 5; } location /b { keepalive_requests 6; } }',
      'the other server only redirects':
        'server { listen 80; return 301 https://$host$request_uri; } server { listen 443 ssl; keepalive_requests 5; }',
      'the other server has no keepalive': 'server { listen 80; keepalive_timeout 0; } server { listen 81; keepalive_requests 5; }',
      'a lone location that sets it': 'location /b { keepalive_requests 5; }',
      'stream only': 'stream { server { listen 1; proxy_pass b; } }',
      'a server from a file that http does not include':
        '# configuration file nginx.conf:\nhttp { keepalive_requests 5; }\n# configuration file sites-available/a:\nserver { listen 80; }',
    },
  },
  'proxy-http11-default': {
    match: {
      'set in another location':
        'server { location /a { proxy_pass http://b; proxy_http_version 1.0; } location /b { proxy_pass http://b; } }',
      'set in another server':
        'http { server { proxy_http_version 1.1; location / { proxy_pass http://b; } } server { location / { proxy_pass http://b; } } }',
      'set in a nested location only': 'location / { proxy_pass http://b; location /a { proxy_http_version 1.1; proxy_pass http://b; } }',
      'proxy_pass in if': 'location / { if ($a) { proxy_pass http://b; } }',
      'proxy_pass in limit_except': 'location / { limit_except GET { proxy_pass http://b; } }',
      'a lone proxy_pass': 'proxy_pass http://b;',
    },
    not: {
      'set in http': 'http { proxy_http_version 1.1; server { location / { proxy_pass http://b; } } }',
      'set in server, proxy_pass in a nested location':
        'server { proxy_http_version 1.1; location / { location /a { proxy_pass http://b; } } }',
      'set in the location around if and limit_except':
        'location / { proxy_http_version 1.1; if ($a) { proxy_pass http://b; } limit_except GET { proxy_pass http://c; } }',
      'set in every location with proxy_pass':
        'server { location /a { proxy_pass http://b; proxy_http_version 1.1; } location /b { root /b; } }',
      'proxy_pass in stream': 'stream { server { listen 1; proxy_pass b; } }',
      'proxy_pass in stream next to http that sets it':
        'http { server { location / { proxy_pass http://b; proxy_http_version 1.1; } } } stream { server { listen 1; proxy_pass b; } }',
      'a stream server without stream': 'server { listen 1; proxy_pass b; }',
    },
  },
  'ssl-verify-client-without-ca': {
    match: {
      'ssl_client_certificate in another server':
        'http { server { listen 443 ssl; ssl_verify_client on; ssl_client_certificate a; } server { listen 444 ssl; ssl_verify_client on; ssl_trusted_certificate b; } }',
      'ssl_trusted_certificate in http': 'http { ssl_trusted_certificate b; server { listen 443 ssl; ssl_verify_client optional; } }',
      'http without servers': 'http { ssl_verify_client on; ssl_trusted_certificate b; }',
      'in stream, with ssl_client_certificate in http':
        'http { ssl_client_certificate a; } stream { server { listen 1 ssl; ssl_verify_client on; ssl_trusted_certificate b; } }',
    },
    not: {
      'ssl_client_certificate in http':
        'http { ssl_client_certificate a; server { listen 443 ssl; ssl_verify_client on; ssl_trusted_certificate b; } }',
      'ssl_client_certificate in every server':
        'http { ssl_verify_client on; ssl_trusted_certificate b; server { ssl_client_certificate a; } }',
      'the two directives in different servers':
        'http { server { listen 443 ssl; ssl_verify_client on; ssl_client_certificate a; } server { listen 444 ssl; ssl_trusted_certificate b; } }',
      'turned off in the server':
        'http { ssl_verify_client on; ssl_trusted_certificate b; server { listen 443 ssl; ssl_verify_client off; } }',
      'optional_no_ca, which never needed it': 'server { listen 443 ssl; ssl_verify_client optional_no_ca; ssl_trusted_certificate b; }',
      'a server without TLS':
        'http { ssl_verify_client on; ssl_trusted_certificate b; server { listen 80; } server { listen 443 ssl; ssl_client_certificate a; } }',
    },
  },
  'www-authenticate-multiple': {
    match: {
      'proxy_intercept_errors in http, error_page in server':
        'http { proxy_intercept_errors on; server { error_page 401 /d; location / { proxy_pass http://b; } } }',
      'both in http': 'http { proxy_intercept_errors on; error_page 401 /d; server { location / { proxy_pass http://b; } } }',
      'error_page in if': 'location / { proxy_pass http://b; proxy_intercept_errors on; if ($a) { error_page 401 /d; } }',
      'proxy_pass in limit_except':
        'server { error_page 401 /d; location / { proxy_intercept_errors on; limit_except GET { proxy_pass http://b; } } }',
      'code after another one, in server':
        'server { error_page 403 401 /d; location / { proxy_pass http://b; proxy_intercept_errors on; } }',
      ...intercepted.match,
    },
    not: {
      'another error_page in the location':
        'http { proxy_intercept_errors on; server { error_page 401 /d; location / { proxy_pass http://b; error_page 404 /n; } } }',
      'code after another one, replaced in the location':
        'server { error_page 403 401 /d; location / { proxy_pass http://b; proxy_intercept_errors on; error_page 404 /n; } }',
      ...intercepted.not,
      'turned off in the location':
        'http { proxy_intercept_errors on; error_page 401 /d; server { location / { proxy_pass http://b; proxy_intercept_errors off; } } }',
      'in two locations':
        'server { location /a { proxy_pass http://b; proxy_intercept_errors on; } location /b { proxy_pass http://b; error_page 401 /d; } }',
      'no proxy_pass': 'http { proxy_intercept_errors on; error_page 401 /d; server { location / { root /a; } } }',
      'proxy_pass only in stream':
        'http { proxy_intercept_errors on; error_page 401 /d; server { listen 80; } } stream { server { listen 1; proxy_pass b; } }',
    },
  },
  'proxy-discarded-body-hang': {
    match: {
      ...pages413.match,
      'a lone error_page': 'error_page 413 @e;',
      'a named location with proxy_pass': 'server { error_page 413 @e; location @e { proxy_pass http://b; } }',
      'a named location with proxy_pass in if': 'server { error_page 413 @e; location @e { if ($a) { proxy_pass http://b; } } }',
      'a named location with an include': 'server { error_page 413 @e; location @e { include e.conf; } }',
      'a named location with try_files':
        'server { error_page 413 @e; location @e { try_files /a @b; } location @b { proxy_pass http://b; } }',
      'a named location that is not pasted': 'server { error_page 413 @e; include l/*.conf; }',
      'a named location of another server': 'server { error_page 413 @e; } server { location @e { return 200 a; } }',
      'a named location that returns only a code, next to an include':
        'server { include a.conf; error_page 413 @e; location @e { return 404; } }',
      'error_page in http': 'http { error_page 413 @e; server { location @e { return 200 a; } } }',
      'auth_request in server':
        'server { auth_request /a; error_page 413 @e; location @e { root /b; } location /a { proxy_pass http://b; } }',
      'a target from a variable': 'server { error_page 413 $e; }',
      'one of two targets is a backend':
        'server { error_page 413 @e; location @e { return 200 a; } location /b { error_page 413 @b; } location @b { proxy_pass http://b; } }',
    },
    not: {
      ...pages413.not,
      'another site': 'server { error_page 413 https://example.com/e; location / { proxy_pass http://b; } }',
      'a named location that returns': 'server { error_page 413 @e; location @e { return 200 a; } location / { proxy_pass http://b; } }',
      'error_page in a location': 'server { location / { proxy_pass http://b; error_page 413 = @e; } location @e { return 200 a; } }',
      'a named location that returns a text, next to an include':
        'server { include a.conf; error_page 413 @e; location @e { return 413 a; } }',
      'a fragment of a server': 'error_page 413 @e; location @e { internal; root /a; }',
    },
  },
  'range-content-range-backend': {
    match: {
      'on in the location': 'location / { proxy_pass http://b; proxy_force_ranges on; }',
      'a lone directive': 'proxy_force_ranges on;',
      'on in http': 'http { proxy_force_ranges on; server { location / { proxy_pass http://b; } } }',
      'off in another location':
        'server { proxy_force_ranges on; location /a { proxy_pass http://b; proxy_force_ranges off; } location /b { proxy_pass http://b; } }',
      'off in server, an include in the location':
        'server { proxy_force_ranges off; location / { proxy_pass http://b; include proxy.conf; } }',
    },
    not: {
      'off in the location': 'location / { proxy_pass http://b; proxy_force_ranges off; }',
      'a lone off': 'proxy_force_ranges off;',
      'on in server, off in the location': 'server { proxy_force_ranges on; location / { proxy_pass http://b; proxy_force_ranges off; } }',
    },
  },
  'fastcgi-http-host': {
    match: {
      'a lone fastcgi_pass': 'fastcgi_pass b:1;',
      'an include that may set it': 'location / { include fastcgi_params; fastcgi_pass b:1; }',
      'another parameter': 'location / { fastcgi_pass b:1; fastcgi_param HTTP_HOSTS $host; }',
      'other parameters in the location': 'server { fastcgi_param HTTP_HOST $host; location / { fastcgi_pass b:1; fastcgi_param A a; } }',
      'an include in the location': 'server { fastcgi_param HTTP_HOST $host; location / { include fastcgi_params; fastcgi_pass b:1; } }',
      'set in another location':
        'server { location /a { fastcgi_pass b:1; fastcgi_param HTTP_HOST $host; } location /b { fastcgi_pass b:1; } }',
      'other parameters in if': 'location / { fastcgi_pass b:1; fastcgi_param HTTP_HOST $host; if ($a) { fastcgi_param A a; } }',
    },
    not: {
      'set in the location': 'location / { fastcgi_pass b:1; fastcgi_param HTTP_HOST $host; }',
      'set next to an include': 'location / { include fastcgi_params; fastcgi_param HTTP_HOST $host; fastcgi_pass b:1; }',
      'set in server': 'server { fastcgi_param HTTP_HOST $host; location / { fastcgi_pass b:1; } }',
      'set next to a nested location without fastcgi_pass':
        'location / { fastcgi_pass b:1; fastcgi_param HTTP_HOST $host; location /a { fastcgi_param A a; } }',
      'set in an included file that is pasted':
        '# configuration file nginx.conf:\nhttp { server { fastcgi_param HTTP_HOST $host; location / { include f.conf; } } }\n# configuration file f.conf:\nfastcgi_pass b:1;',
    },
  },
  'proxy-uri-escape-special-chars': {
    match: {
      'a prefix location': 'location /a/ { proxy_pass http://b/c/; }',
      'a lone proxy_pass': 'proxy_pass http://b/c;',
      'rewrite in a = location': 'location = /a { rewrite ^ /d$arg_a break; proxy_pass http://b/c; }',
      'rewrite in if in a = location': 'location = /a { if ($a) { rewrite ^ /d$arg_a break; } proxy_pass http://b/c; }',
      'an include in a = location': 'location = /a { include proxy.conf; proxy_pass http://b/c; }',
      'try_files in a = location': 'location = /a { try_files /d$arg_a =404; proxy_pass http://b/c; }',
      'a = location with a character that is escaped': 'location = "/a{b}" { proxy_pass http://b/c; }',
      'a prefix location next to a = location':
        'server { location = /a { proxy_pass http://b/c; } location /d { proxy_pass http://b/c; } }',
    },
    not: {
      'a = location': 'location = /a { proxy_pass http://b/c; }',
      'a = location without a space': 'server { location =/a.html { proxy_pass http://b/c; } }',
      'a = location, rewrite in another one': 'server { location = /a { proxy_pass http://b/c; } location /d { rewrite ^ /a last; } }',
    },
  },
  'cache-control-delta-seconds': cached(['Cache-Control'], ['Expires', 'X-Accel-Expires']),
  'proxy-cache-expires-cache-control': cached(['Cache-Control', 'Expires'], ['X-Accel-Expires', 'Set-Cookie']),
  'proxy-cache-x-accel-expires-order': cached(['X-Accel-Expires'], ['Expires', 'Cache-Control']),
  ...Object.fromEntries(
    [
      'chunked-bare-lf-backend',
      'proxy-connection-dropped',
      'proxy-duplicate-single-headers',
      'proxy-extra-data-discarded',
      'proxy-invalid-content-length',
    ].map((id) => [id, httpProxy]),
  ),
  ...Object.fromEntries(changes.filter((c) => c.condition.type === 'any').map((c) => [c.id, anyHttp])),
  'proxy-cache-x-accel-redirect': anyCase(
    'proxy_ignore_headers',
    'X-Accel-Redirect',
    ['Expires', 'Vary'],
    ['X-Accel-Expires', 'X-Accel-Redirects'],
    inLocation,
  ),
  'mail-cram-md5-auth-wait': anyCase(
    'imap_auth',
    'cram-md5',
    ['plain', 'login'],
    ['external', 'cram-md'],
    (line) => `mail { server { listen 143; ${line} } }`,
  ),
  'dav-put-location-escape': anyCase('dav_methods', 'PUT', ['DELETE', 'MKCOL'], ['MOVE', 'PUTS'], inLocation),
  'dav-copy-same-resource': anyCase('dav_methods', 'COPY', ['DELETE', 'MKCOL'], ['MOVE', 'COPYS'], inLocation),
  'resolver-ipv4-off': anywhere('resolver', 'ipv4=off', ['127.0.0.1', 'valid=5s'], ['ipv6=off', 'IPV4=off'], (line) => `http { ${line} }`),
  'dav-copy-alias-destination': {
    match: {
      'dav_methods in server': 'server { dav_methods PUT COPY; location /a/ { alias /b/; } }',
      'dav_methods in http': 'http { dav_methods COPY; server { location /a/ { alias /b/; } } }',
      'alias in the outer location': 'location /a/ { alias /b/; location /a/c/ { dav_methods COPY; } }',
    },
    not: {
      'turned off in the location': 'server { dav_methods COPY; location /a/ { alias /b/; dav_methods off; } }',
      'other methods in the location': 'server { dav_methods COPY; location /a/ { alias /b/; dav_methods PUT; } }',
      'in two locations': 'server { location /a/ { alias /b/; } location /c/ { dav_methods COPY; } }',
      'root in the inner location': 'location /a/ { alias /b/; location /a/c/ { root /d; dav_methods COPY; } }',
      'alias in a regex location': 'server { dav_methods COPY; location ~ ^/a/(.*)$ { alias /b/$1; } }',
    },
  },
}

const ssl = {
  match: {
    'set in a server on another port': 'http { server { listen 443 ssl; } server { listen 444 ssl; ssl_protocols TLSv1.2; } }',
    'not set in the default server of the address':
      'http { server { listen 443 ssl; ssl_protocols TLSv1.2; } server { listen *:443 ssl default_server; } }',
    'not set in the first server of the address': 'http { server { listen 443 ssl; } server { listen 443 ssl; ssl_protocols TLSv1.2; } }',
    'ssl on another listen of the same address': 'http { server { listen 443; } server { listen 443 ssl; ssl_protocols TLSv1.2; } }',
    'set in http, not in stream':
      'http { ssl_protocols TLSv1.2; server { listen 443 ssl; } } stream { server { listen 1 ssl; proxy_pass b; } }',
    'set in stream, not in http': 'http { server { listen 443 ssl; } } stream { ssl_protocols TLSv1.2; server { listen 1 ssl; } }',
  },
  not: {
    'set in http': 'http { ssl_protocols TLSv1.2; server { listen 443 ssl; } server { listen 444 ssl; } }',
    'set in every TLS server': 'http { server { listen 80; } server { listen 443 ssl; ssl_protocols TLSv1.2; } }',
    'set in the default server of the address':
      'http { server { listen 443 ssl; } server { listen 443 ssl default_server; ssl_protocols TLSv1.2; } }',
    'set above a server without http': 'ssl_protocols TLSv1.2; server { listen 443 ssl; }',
    'QUIC only': 'http { server { listen 443 quic; } }',
  },
}

describe.each(Object.entries({ ...cases, 'ssl-protocols-default': ssl, 'ssl-protocols-tlsv1-disabled': ssl }))(
  '%s',
  (id, { match, not }) => {
    const listed = (conf: string) => {
      const { directives, errors } = readConfig(conf, parse)
      expect(errors).toEqual([])
      return changes.filter((c) => matches(c.condition, directives)).map((c) => c.id)
    }
    it.each(Object.entries(match))('matches: %s', (_, conf) => expect(listed(conf)).toContain(id))
    it.each(Object.entries(not))('does not match: %s', (_, conf) => expect(listed(conf)).not.toContain(id))
  },
)
