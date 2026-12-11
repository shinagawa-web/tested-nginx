import { describe, expect, it } from 'vitest'
import { readConfig, resolveIncludes } from '../src/config'
import { changes } from '../src/data'
import { parse } from '../src/engine-node'
import { matches, toCheck } from '../src/match'

const tree = (conf: string) => {
  const { directives, errors } = readConfig(conf, parse)
  expect(errors).toEqual([])
  return directives
}

const PLAIN = 'server {\n    listen 80;\n    location / {\n        return 200;\n    }\n}'

describe('matches against the recorded changes', () => {
  it('has changes to check', () => {
    expect(changes.length).toBeGreaterThan(0)
  })

  it.each(changes.map((c) => [c.id, c] as const))('%s: its own test config matches its condition', (_, c) => {
    expect(matches(c.condition, tree(c.exchange.config))).toBe(true)
  })

  it.each(changes.filter((c) => c.condition.type !== 'any' && c.condition.type !== 'unset').map((c) => [c.id, c] as const))(
    '%s: a plain HTTP server does not match',
    (_, c) => {
      expect(matches(c.condition, tree(PLAIN))).toBe(false)
    },
  )
})

const m = (k: Parameters<typeof matches>[0], conf: string) => matches(k, tree(conf))

describe('matches: listen parameters', () => {
  const http2 = { type: 'param', directive: 'listen', parameter: 'http2' } as const
  it('finds the parameter on any listen', () => {
    expect(m(http2, 'listen 443 ssl http2;')).toBe(true)
    expect(m(http2, 'listen [::]:443 ssl http2;')).toBe(true)
    expect(m(http2, 'listen 80; listen 443 http2;')).toBe(true)
  })
  it('ignores other listens, comments and other directives', () => {
    expect(m(http2, 'listen 443 ssl;')).toBe(false)
    expect(m(http2, '# listen 443 http2;\nlisten 443 ssl;')).toBe(false)
    expect(m(http2, 'listen 443 ssl; # http2 later')).toBe(false)
    expect(m(http2, 'server_name http2;')).toBe(false)
    expect(m(http2, 'listen 443 ssl;\nhttp2 on;')).toBe(false)
  })
})

describe('matches: directives', () => {
  const proxyPass = { type: 'uses', directive: 'proxy_pass' } as const
  it('finds a directive after ; { } or a line start', () => {
    expect(m(proxyPass, 'location / {\n    proxy_pass http://app;\n}')).toBe(true)
    expect(m(proxyPass, 'location /{proxy_pass http://app;}')).toBe(true)
  })
  it('does not take a longer name or a comment for it', () => {
    expect(m(proxyPass, 'proxy_pass_header X-A;')).toBe(false)
    expect(m(proxyPass, 'fastcgi_pass unix:/run/php.sock;')).toBe(false)
    expect(m(proxyPass, '# proxy_pass http://app;')).toBe(false)
    expect(m({ type: 'uses', directive: 'proxy_cache' }, 'proxy_cache_path /tmp/c keys_zone=z:1m;')).toBe(false)
  })

  const r407 = { type: 'usesWith', directive: 'return', args: '407' } as const
  it('matches the arguments as whole words', () => {
    expect(m(r407, 'return 407;')).toBe(true)
    expect(m(r407, 'return 407 "auth";')).toBe(true)
    expect(m(r407, 'return 4070;')).toBe(false)
    expect(m(r407, 'return 200;')).toBe(false)
    expect(m({ type: 'usesWith', directive: 'protocol', args: 'imap' }, 'protocol smtp;')).toBe(false)
  })
  it('finds PUT anywhere in dav_methods', () => {
    const put = { type: 'usesWith', directive: 'dav_methods', args: 'PUT' } as const
    expect(m(put, 'dav_methods PUT DELETE;')).toBe(true)
    expect(m(put, 'dav_methods DELETE PUT;')).toBe(true)
    expect(m(put, 'dav_methods DELETE MKCOL;')).toBe(false)
    expect(m(put, 'dav_methods off;')).toBe(false)
  })

  it('keeps the order of the arguments of other directives', () => {
    const host = { type: 'usesWith', directive: 'proxy_set_header', args: 'Host ""' } as const
    expect(m(host, 'proxy_set_header Host "";')).toBe(true)
    expect(m(host, 'proxy_set_header "" Host;')).toBe(false)
    expect(m(r407, 'return 302 407;')).toBe(false)
  })

  it('finds $http_ variables but not $https', () => {
    const v = { type: 'var', prefix: '$http_' } as const
    expect(m(v, 'proxy_set_header X-User $http_x_user;')).toBe(true)
    expect(m(v, 'if ($https) { return 301; }')).toBe(false)
    expect(m(v, '# $http_x_user')).toBe(false)
  })
})

describe('matches: ssl_protocols left at the default', () => {
  const k = { type: 'absent', directive: 'ssl_protocols', with: 'listen ... ssl' } as const
  it('needs an ssl listen and no ssl_protocols', () => {
    expect(m(k, 'listen 443 ssl;')).toBe(true)
    expect(m(k, 'listen 443 ssl;\nssl_protocols TLSv1.2 TLSv1.3;')).toBe(false)
    expect(m(k, 'listen 443 ssl;\n# ssl_protocols TLSv1.2;')).toBe(true)
    expect(m(k, 'listen 80;')).toBe(false)
  })
})

describe('matches: a directive left at its default', () => {
  const k = { type: 'unset', directive: 'keepalive_requests' } as const
  it('needs the directive not to be set', () => {
    expect(m(k, 'server {\n    listen 80;\n}')).toBe(true)
    expect(m(k, 'server {\n    keepalive_requests 100;\n}')).toBe(false)
    expect(m(k, '# keepalive_requests 100;')).toBe(true)
  })
})

describe('matches: listen options redefined on one address', () => {
  const k = { type: 'protocolRedefined' } as const
  it('flags a socket option on one listen and a protocol on another of the same address', () => {
    expect(m(k, 'listen 443 ssl reuseport;\nlisten 443 http2;')).toBe(true)
    expect(m(k, 'listen *:443 reuseport;\nlisten 0.0.0.0:443 ssl;')).toBe(true)
  })
  it('leaves different addresses and plain repeats alone', () => {
    expect(m(k, 'listen 443 ssl reuseport;\nlisten 8443 http2;')).toBe(false)
    expect(m(k, 'listen 80;\nlisten 80;')).toBe(false)
    expect(m(k, 'listen 443 ssl reuseport;\nlisten 443 ssl;')).toBe(false)
  })
})

describe('resolveIncludes', () => {
  const files = [
    { path: 'nginx/conf.d/b.conf', text: 'proxy_pass http://b;' },
    { path: 'nginx/conf.d/a.conf', text: 'listen 443 ssl;' },
    { path: 'nginx/nginx.conf', text: 'http {\n    include /etc/nginx/conf.d/*.conf;\n}' },
  ]
  it('starts at nginx.conf and follows include globs in name order', () => {
    const out = resolveIncludes(files)
    const at = (p: string) => out.indexOf(`# configuration file ${p}:`)
    expect(at('nginx/nginx.conf')).toBe(0)
    expect(at('nginx/conf.d/a.conf')).toBeGreaterThan(0)
    expect(at('nginx/conf.d/b.conf')).toBeGreaterThan(at('nginx/conf.d/a.conf'))
  })
  it('gives text that matches checks against the included files', () => {
    const out = resolveIncludes(files)
    expect(m({ type: 'uses', directive: 'proxy_pass' }, out)).toBe(true)
    expect(m({ type: 'absent', directive: 'ssl_protocols', with: 'listen ... ssl' }, out)).toBe(true)
  })
  it('keeps files nothing includes and survives include loops', () => {
    const out = resolveIncludes([
      { path: 'a.conf', text: 'include b.conf;' },
      { path: 'b.conf', text: 'include a.conf;' },
      { path: 'other.conf', text: 'listen 80;' },
    ])
    for (const p of ['a.conf', 'b.conf', 'other.conf']) expect(out.split(`# configuration file ${p}:`).length).toBe(2)
  })
  it('accepts Windows paths', () => {
    const out = resolveIncludes([
      { path: 'nginx\\nginx.conf', text: 'include conf.d/*.conf;' },
      { path: 'nginx\\conf.d\\x.conf', text: 'return 407;' },
    ])
    expect(out.indexOf('nginx/nginx.conf')).toBeLessThan(out.indexOf('nginx/conf.d/x.conf'))
  })
})

describe('resolveIncludes with a check for readable files', () => {
  const readable = (text: string) => readConfig(text, parse).errors.length === 0
  const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
  const main = { path: 'nginx/nginx.conf', text: 'http { include /etc/nginx/sites-enabled/*; include conf.d/*.conf; }' }
  const paths = (files: { path: string; text: string }[]) =>
    [...resolveIncludes(files, readable).matchAll(/^# configuration file (.+):$/gm)].map((x) => x[1])
  it('leaves out a file that nginx.conf does not include and that is not a config', () => {
    const files = [
      main,
      { path: 'nginx/ssl/a.pem', text: PEM },
      { path: 'nginx/sites-available/a', text: 'server { proxy_pass http://b; }' },
    ]
    expect(paths(files)).toEqual(['nginx/nginx.conf', 'nginx/sites-available/a'])
    expect(m({ type: 'uses', directive: 'proxy_pass' }, resolveIncludes(files, readable))).toBe(true)
  })
  it('keeps a broken file that nginx.conf includes', () => {
    expect(paths([main, { path: 'nginx/conf.d/a.conf', text: 'server { listen 80 }' }])).toEqual([
      'nginx/nginx.conf',
      'nginx/conf.d/a.conf',
    ])
  })
  it('keeps every file when there is no nginx.conf', () => {
    const files = [
      { path: 'conf.d/a.conf', text: 'listen 80;' },
      { path: 'conf.d/b.conf', text: 'listen 80' },
    ]
    expect(paths(files)).toEqual(['conf.d/a.conf', 'conf.d/b.conf'])
  })
})

describe('what the upgrade form lists', () => {
  it('lists only the changes that affect every config or a default when the config is plain', () => {
    const plain = tree('server {\n    listen 80;\n}')
    expect(changes.filter((c) => matches(c.condition, plain)).map((c) => c.id)).toEqual(
      changes.filter((c) => c.condition.type === 'any' || c.condition.type === 'unset').map((c) => c.id),
    )
  })
  it.each([
    ['ssl-client-certificate-aux', 'ssl_client_certificate "/etc/ssl/ca.pem";', '/etc/ssl/ca.pem'],
    ['ssl-crl-without-crl', 'ssl_crl /etc/ssl/crl.pem;', '/etc/ssl/crl.pem'],
    ['working-directory-invalid', 'working_directory /var/lib/nginx;', '/var/lib/nginx'],
  ])('%s: the only change that names something to check', (id, line, path) => {
    const t = tree(`server {\n    listen 443 ssl;\n    ${line}\n}`)
    const listed = changes.filter((c) => matches(c.condition, t) && toCheck(c.condition, t).length)
    expect(listed.map((c) => [c.id, toCheck(c.condition, t)])).toEqual([[id, [path]]])
  })
})

describe('matches: include with a wildcard', () => {
  const geo = { type: 'includeWildcard', directive: 'geo' } as const
  it('finds a wildcard include inside the block', () => {
    expect(m(geo, 'geo $a { default 0; include /etc/nginx/geo-*.conf; }')).toBe(true)
    expect(m(geo, 'geo $remote_addr $a {\n  include conf.d/geo-[ab].conf;\n}')).toBe(true)
  })
  it('ignores a plain include, other blocks and comments', () => {
    expect(m(geo, 'geo $a { include /etc/nginx/geo.conf; }')).toBe(false)
    expect(m(geo, 'geo $a { default 0; } include /etc/nginx/conf.d/*.conf;')).toBe(false)
    expect(m(geo, 'geo $a { default 0; # include /etc/nginx/geo-*.conf;\n}')).toBe(false)
  })
})

describe('matches: long parameter name', () => {
  const k = { type: 'longParamName', directive: 'fastcgi_param' } as const
  it('finds a name of 128 bytes or longer', () => {
    expect(m(k, `fastcgi_param ${'N'.repeat(128)} 1;`)).toBe(true)
    expect(m(k, `location / { fastcgi_param "${'N'.repeat(200)}" $uri; }`)).toBe(true)
  })
  it('ignores shorter names, other directives and comments', () => {
    expect(m(k, `fastcgi_param ${'N'.repeat(127)} 1;`)).toBe(false)
    expect(m(k, `uwsgi_param ${'N'.repeat(128)} 1;`)).toBe(false)
    expect(m(k, `# fastcgi_param ${'N'.repeat(128)} 1;`)).toBe(false)
  })
})

describe('matches: long location prefix', () => {
  const k = { type: 'longLocation' } as const
  it('finds a location longer than 255 bytes', () => {
    expect(m(k, `location /${'a'.repeat(255)} { return 200; }`)).toBe(true)
    expect(m(k, `location = /blog/${'記'.repeat(86)} { }`)).toBe(true)
    expect(m(k, `server { location ^~ /${'a'.repeat(300)} { } }`)).toBe(true)
    expect(m(k, `location = /${'a'.repeat(300)} { }`)).toBe(true)
  })
  it('ignores shorter prefixes, regex locations and comments', () => {
    expect(m(k, `location /${'a'.repeat(254)} { }`)).toBe(false)
    expect(m(k, `location = /blog/${'記'.repeat(83)} { }`)).toBe(false)
    expect(m(k, `location ~ /${'a'.repeat(300)} { }`)).toBe(false)
    expect(m(k, `# location /${'a'.repeat(300)} { }`)).toBe(false)
  })
})

describe('matches: listen parameter inside a block', () => {
  const k = { type: 'param', directive: 'listen', parameter: 'deferred', block: 'stream' } as const
  it('finds the parameter on a listen inside the block', () => {
    expect(m(k, 'stream { server { listen 12345 deferred; return ok; } }')).toBe(true)
  })
  it('ignores the parameter outside the block, other listens and comments', () => {
    expect(m(k, 'http { server { listen 80 deferred; } } stream { server { listen 12345; } }')).toBe(false)
    expect(m(k, 'stream { server { listen 12345 reuseport; } }')).toBe(false)
    expect(m(k, 'stream { server { # listen 12345 deferred;\n listen 12345; } }')).toBe(false)
  })
})

describe('matches: parameter with a value', () => {
  const k = { type: 'param', directive: 'proxy_cache_path', parameter: 'min_free=' } as const
  it('finds the parameter with any value', () => {
    expect(m(k, 'proxy_cache_path /tmp/c keys_zone=a:1m min_free=1m;')).toBe(true)
  })
  it('ignores other parameters and other directives', () => {
    expect(m(k, 'proxy_cache_path /tmp/c keys_zone=a:1m max_size=1m;')).toBe(false)
    expect(m(k, 'fastcgi_cache_path /tmp/c keys_zone=a:1m min_free=1m;')).toBe(false)
  })
})

describe('matches: directive inside a block', () => {
  const k = { type: 'inBlock', directive: 'resolver', block: 'upstream' } as const
  it('finds the directive inside the block', () => {
    expect(m(k, 'upstream b { resolver 127.0.0.1; server 127.0.0.1:8080; }')).toBe(true)
    expect(m(k, 'upstream b {\n  zone b 64k;\n  resolver 10.0.0.1 valid=5s;\n}')).toBe(true)
  })
  it('finds the directive in a nested block', () => {
    const s = { type: 'inBlock', directive: 'ssl_stapling', block: 'stream' } as const
    expect(m(s, 'stream { server { listen 443 ssl; ssl_stapling on; } }')).toBe(true)
    expect(m(s, 'http { server { ssl_stapling on; } } stream { server { listen 1; } }')).toBe(false)
  })
  it('ignores the directive outside the block, longer names and comments', () => {
    expect(m(k, 'resolver 127.0.0.1; upstream b { server 127.0.0.1:8080; }')).toBe(false)
    expect(m(k, 'upstream b { resolver_timeout 5s; }')).toBe(false)
    expect(m(k, 'upstream b { # resolver 127.0.0.1;\n}')).toBe(false)
  })
})

describe('matches: IPv6 address in square brackets', () => {
  const k = { type: 'ipv6Brackets', directive: 'proxy_bind' } as const
  it('finds a bracketed address with no port', () => {
    expect(m(k, 'proxy_bind [::1];')).toBe(true)
    expect(m(k, 'location / { proxy_bind [2001:db8::1] transparent; }')).toBe(true)
  })
  it('ignores a port, plain addresses, other directives and comments', () => {
    expect(m(k, 'proxy_bind [::1]:0;')).toBe(false)
    expect(m(k, 'proxy_bind ::1;')).toBe(false)
    expect(m(k, 'fastcgi_bind [::1];')).toBe(false)
    expect(m(k, '# proxy_bind [::1];')).toBe(false)
  })
})

describe('matches: directives used without another', () => {
  const k = {
    type: 'usesWithout',
    directives: ['ssl_verify_client', 'ssl_trusted_certificate'],
    without: 'ssl_client_certificate',
  } as const
  it('needs every directive and not the other one', () => {
    expect(m(k, 'server { ssl_verify_client on; ssl_trusted_certificate ca.crt; }')).toBe(true)
    expect(m(k, 'server { ssl_verify_client on; ssl_trusted_certificate ca.crt; ssl_client_certificate ca.crt; }')).toBe(false)
    expect(m(k, 'server { ssl_verify_client on; }')).toBe(false)
  })
})

describe('matches: stream server with no handler', () => {
  const k = { type: 'streamNoHandler' } as const
  it('finds a stream server without proxy_pass, return or pass', () => {
    expect(m(k, 'stream { server { listen 12345; } }')).toBe(true)
    expect(m(k, 'stream { server { listen 1; return ok; } server { listen 2; proxy_pass b; } }')).toBe(false)
    expect(m(k, 'http { server { listen 80; } }')).toBe(false)
  })
})

describe('matches: rewrite with two or more captures', () => {
  const k = { type: 'rewriteCaptures' } as const
  it('finds a replacement with two different captures', () => {
    expect(m(k, 'location / { rewrite ^/((.*))$ http://127.0.0.1:8080/$1$2 redirect; }')).toBe(true)
    expect(m(k, 'rewrite "^/((a) b)$" /${1}x${2};')).toBe(true)
  })
  it('ignores one capture, captures only in the regex, other directives and comments', () => {
    expect(m(k, 'rewrite ^/(.*)$ /$1 last;')).toBe(false)
    expect(m(k, 'rewrite ^/(.*)$ /$1$1 last;')).toBe(false)
    expect(m(k, 'rewrite ^/(a)(b)$ /x$args;')).toBe(false)
    expect(m(k, 'return 302 /$1$2;')).toBe(false)
    expect(m(k, '# rewrite ^/((.*))$ /$1$2;')).toBe(false)
  })
})

describe('matches: map with a regex key', () => {
  const k = { type: 'mapRegex' } as const
  it('finds a map entry whose key starts with ~', () => {
    expect(m(k, 'map $arg_m $m {\n    ~^(.+)$ M;\n    default D;\n}')).toBe(true)
    expect(m(k, 'map $uri $m { default D; "~*^/a" A; }')).toBe(true)
  })
  it('ignores maps of plain keys, other blocks and comments', () => {
    expect(m(k, 'map $uri $m { default D; /a A; }')).toBe(false)
    expect(m(k, 'geo $g { default 0; 10.0.0.0/8 1; }\nlocation ~ ^/a { return 200; }')).toBe(false)
    expect(m(k, 'map $uri $m { default D;\n# ~^/a A;\n}')).toBe(false)
  })
})

describe('matches: working_directory naming a missing directory', () => {
  const k = { type: 'missingDir', directive: 'working_directory' } as const
  it('finds working_directory with any value', () => {
    expect(m(k, 'working_directory /nonexistent;')).toBe(true)
    expect(m(k, 'working_directory /var/lib/nginx;')).toBe(true)
  })
  it('ignores configs without it', () => {
    expect(m(k, 'worker_processes 1;')).toBe(false)
  })
})

describe('toCheck: a file or directory the page cannot read', () => {
  it.each([
    [
      { type: 'fileHas', directive: 'ssl_client_certificate', content: 'x' },
      'ssl_client_certificate "/etc/ssl/ca.pem";',
      '/etc/ssl/ca.pem',
    ],
    [{ type: 'fileLacks', directive: 'ssl_crl', content: 'CRL' }, 'ssl_crl /etc/ssl/crl.pem;', '/etc/ssl/crl.pem'],
    [{ type: 'missingDir', directive: 'working_directory' }, 'working_directory /var/lib/nginx;', '/var/lib/nginx'],
  ] as const)('$0.type names what the config gives $0.directive', (k, line, path) => {
    expect(toCheck(k, tree(`server {\n    ${line}\n}`))).toEqual([path])
    expect(toCheck(k, tree(`${line}\nserver { ${line} }`))).toEqual([path])
    expect(toCheck(k, tree('server {\n    listen 443 ssl;\n}'))).toEqual([])
    expect(toCheck(k, tree(`# ${line}`))).toEqual([])
  })
  it('names nothing for other conditions', () => {
    expect(toCheck({ type: 'uses', directive: 'ssl_crl' }, tree('ssl_crl /etc/ssl/crl.pem;'))).toEqual([])
  })
})

describe('matches: intercepted 401', () => {
  const k: Parameters<typeof matches>[0] = {
    type: 'together',
    all: [
      { type: 'usesWith', directive: 'proxy_intercept_errors', args: 'on' },
      { type: 'usesWith', directive: 'error_page', args: '401' },
    ],
  }
  it('needs proxy_intercept_errors on and error_page 401 in the same location', () => {
    expect(m(k, 'location / { proxy_pass http://b; proxy_intercept_errors on; error_page 401 /denied; }')).toBe(true)
    expect(m(k, 'location / { proxy_pass http://b; proxy_intercept_errors on; error_page 404 /nf; }')).toBe(false)
    expect(m(k, 'location / { proxy_pass http://b; proxy_intercept_errors on; }')).toBe(false)
  })
})

describe('matches: proxy_pass without proxy_http_version', () => {
  const k = { type: 'usesWithout', directives: ['proxy_pass'], without: 'proxy_http_version' } as const
  it('flags proxy_pass only when proxy_http_version is not set', () => {
    expect(m(k, 'location / { proxy_pass http://b; }')).toBe(true)
    expect(m(k, 'location / { proxy_pass http://b; proxy_http_version 1.1; }')).toBe(false)
    expect(m(k, 'location / { proxy_pass http://b; # proxy_http_version 1.1;\n}')).toBe(true)
  })
})

describe('matches: a server that speaks HTTP/2', () => {
  const k = { type: 'http2' } as const
  it('finds http2 on in http, in server, or http2 on a listen', () => {
    expect(m(k, 'http {\n    http2 on;\n    server {\n        listen 443 ssl;\n    }\n}')).toBe(true)
    expect(m(k, 'http {\n    server {\n        listen 443 ssl;\n        http2 on;\n    }\n}')).toBe(true)
    expect(m(k, 'http {\n    server {\n        listen 443 ssl http2;\n    }\n}')).toBe(true)
    expect(m(k, 'server {\n    listen 443 ssl;\n    http2 on;\n}')).toBe(true)
    expect(m(k, 'http {\n    server {\n        listen 80;\n    }\n    http2 on;\n}')).toBe(true)
  })
  it('lets http2 off in server override http, and defaults to off', () => {
    expect(m(k, 'http {\n    http2 on;\n    server {\n        listen 443 ssl;\n        http2 off;\n    }\n}')).toBe(false)
    expect(
      m(
        k,
        'http {\n    http2 on;\n    server {\n        listen 443 ssl;\n        http2 off;\n    }\n    server {\n        listen 8443 ssl;\n    }\n}',
      ),
    ).toBe(true)
    expect(m(k, 'http {\n    http2 off;\n    server {\n        listen 443 ssl;\n    }\n}')).toBe(false)
    expect(m(k, 'http {\n    server {\n        listen 443 ssl;\n    }\n}')).toBe(false)
    expect(m(k, 'http {\n    server {\n        listen 443 ssl;\n        # http2 on;\n    }\n}')).toBe(false)
  })
  it('does not take a mail or stream server for an HTTP one', () => {
    expect(m(k, 'http {\n    http2 on;\n}\nstream {\n    server {\n        listen 443;\n    }\n}')).toBe(false)
  })
})

describe('matches: the protocol of a mail server', () => {
  const imap = { type: 'mailProtocol', protocol: 'imap' } as const
  const smtp = { type: 'mailProtocol', protocol: 'smtp' } as const
  it('takes the protocol from the listen port when protocol is not written', () => {
    expect(m(imap, 'mail {\n    server {\n        listen 143;\n    }\n}')).toBe(true)
    expect(m(imap, 'mail {\n    server {\n        listen 127.0.0.1:993 ssl;\n    }\n}')).toBe(true)
    expect(m(smtp, 'mail {\n    server {\n        listen [::]:587;\n    }\n}')).toBe(true)
    expect(m(smtp, 'mail {\n    server {\n        listen 143;\n    }\n}')).toBe(false)
    expect(m(imap, 'mail {\n    server {\n        listen 110;\n    }\n}')).toBe(false)
    expect(m(imap, 'mail {\n    server {\n        listen 1430;\n    }\n}')).toBe(false)
  })
  it('uses the first listen whose port names a protocol', () => {
    expect(m(imap, 'mail {\n    server {\n        listen 8143;\n        listen 143;\n    }\n}')).toBe(true)
    expect(m(imap, 'mail {\n    server {\n        listen 25;\n        listen 143;\n    }\n}')).toBe(false)
  })
  it('lets an explicit protocol override the port, before or after listen', () => {
    expect(m(imap, 'mail {\n    server {\n        listen 25;\n        protocol imap;\n    }\n}')).toBe(true)
    expect(m(smtp, 'mail {\n    server {\n        listen 25;\n        protocol imap;\n    }\n}')).toBe(false)
    expect(m(smtp, 'mail {\n    server {\n        protocol smtp;\n        listen 143;\n    }\n}')).toBe(true)
    expect(m(imap, 'mail {\n    server {\n        listen 2525;\n        protocol imap;\n    }\n}')).toBe(true)
  })
  it('does not take an HTTP server on a mail port for a mail server', () => {
    expect(m(imap, 'http {\n    server {\n        listen 143;\n    }\n}')).toBe(false)
  })
})
