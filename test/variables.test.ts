import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/config'
import { changes } from '../src/data'
import { parse } from '../src/engine-node'
import { matches } from '../src/match'

const http = (conf: string) => `http { ${conf} }`
const rewrite = (line: string) => `server { location / { ${line} } }`
const split = (shares: string) => `split_clients $remote_addr $v { ${shares} }`
const REGEX_MAP = 'map $arg_a $m { ~^a 1; }'
const PARAM = 'server { location / { fastcgi_pass a:1; fastcgi_param CONTENT_LENGTH $content_length; } }'

const cookies = {
  match: {
    'a cookie variable': 'return 200 $cookie_x;',
    'a cookie variable in braces': 'return 200 "${cookie_x}y";',
    'userid on': 'server { listen 80; userid on; }',
    'userid v1': 'userid v1;',
    'userid log': 'http { userid log; }',
  },
  not: {
    'the whole Cookie header': 'return 200 $http_cookie;',
    'userid off': 'server { listen 80; userid off; }',
    'only other userid directives': 'server { listen 80; userid_name a; }',
  },
}

const cases: Record<string, { match: Record<string, string>; not: Record<string, string> }> = {
  'rewrite-escape-quote': {
    match: {
      'a capture in a redirect': rewrite('rewrite ^/a/(.*)$ /b/$1 redirect;'),
      'a capture in a permanent redirect': rewrite('rewrite ^/a/(.*)$ /b/$1 permanent;'),
      'a capture after http://': 'rewrite ^/(.*)$ http://a/$1;',
      'a capture after https://': 'rewrite ^/(.*)$ https://a/$1 last;',
      'a capture after $scheme': 'rewrite ^/(.*)$ $scheme://a/$1;',
      'a capture in the query string': 'rewrite ^/(.*)$ /i?q=$1 last;',
      'a capture in the query string, with break': rewrite('rewrite ^/(.*)$ /i?a=b&q=$1 break;'),
      'a query string that the next rewrite inherits': rewrite('rewrite ^/a /b?c=1; rewrite ^/(.*)$ /d/$1 last;'),
      'a query string before a file that was not pasted': 'server { rewrite ^/a /b?c=1; include d.conf; }',
      'a capture in set next to a rewrite': 'server { rewrite ^/a$ /b last; location ~ ^/c/(.*)$ { set $d $1; } }',
    },
    not: {
      'no capture': 'rewrite ^/a$ /b last;',
      'no capture in a redirect': 'rewrite ^/a$ https://a/b permanent;',
      'only variables in a redirect': 'rewrite ^ https://$host$request_uri? permanent;',
      'a capture in the path only': rewrite('rewrite ^/a/(.*)$ /b/$1 last;'),
      'a capture before the query string': 'rewrite ^/a/(.*)$ /b/$1?c=1 last;',
      'a capture before a last ?': 'rewrite ^/a/(.*)$ /b/$1? last;',
      'a group that is not used': 'rewrite ^/(a|b)$ /c?d=1 last;',
      'a capture in return only': 'location ~ ^/(.*)$ { return 301 https://a/$1; }',
    },
  },
  'http-variable-duplicate-headers': {
    match: {
      'any other header': 'return 200 $http_x;',
      'in braces': 'return 200 "${http_x}y";',
      'next to $http_host': 'proxy_set_header Host $http_host; proxy_set_header A $http_user_agent;',
      'in the same string as $http_host': 'return 200 $http_host$http_x;',
      'a longer name than $http_host': 'return 200 $http_host_a;',
      'a shorter name than $http_x_forwarded_for': 'return 200 $http_x_forwarded;',
      'a header that gives 400, in the access log': 'log_format a $http_authorization;',
      'a map source': 'map $http_x $y { default 1; }',
    },
    not: {
      'only $http_host': 'server { location / { proxy_pass http://b; proxy_set_header Host $http_host; } }',
      'only $http_host in braces': 'return 301 https://${http_host}/a;',
      'only $http_cookie': 'if ($http_cookie ~ a) { return 403; }',
      'only $http_x_forwarded_for': 'log_format a "$remote_addr $http_x_forwarded_for";',
      'only $https': 'return 200 $https;',
      'only response headers': 'return 200 $sent_http_x$upstream_http_x;',
    },
  },
  'map-regex-capture-overflow': {
    match: {
      'a numbered capture in a location': http(`${REGEX_MAP} server { location ~ ^/(a)$ { return 200 $1; } }`),
      'a numbered capture in the map': http('map $arg_a $m { ~^(a) $1; }'),
      'a named capture': http(`${REGEX_MAP} server { server_name ~^(?<s>a)$; root /$s; }`),
      'a named capture in braces': http(`${REGEX_MAP} server { server_name ~^(?P<s>a)$; root /\${s}b; }`),
      'a map without http': REGEX_MAP,
      'a map next to a server, without http': `${REGEX_MAP} server { return 200 $m; }`,
      'an include that was not pasted': http(`${REGEX_MAP} include conf.d/*.conf;`),
      'an include that was not pasted at the end of a pasted file':
        '# configuration file /n/nginx.conf:\nhttp { include /n/a.conf; server { listen 80; } }\n# configuration file /n/a.conf:\nmap $arg_a $m { ~^a 1; }\ninclude /n/b.conf;',
      'a capture in an included file':
        '# configuration file /n/nginx.conf:\nhttp { map $arg_a $m { ~^a 1; } include /n/a.conf; }\n# configuration file /n/a.conf:\nserver { location ~ ^/(a)$ { return 200 $1; } }',
      'a volatile map': http('map $arg_a $m { volatile; ~^a 1; }'),
    },
    not: {
      'no capture in a whole config': http(`include mime.types; ${REGEX_MAP} server { return 200 $m; }`),
      'an include outside http that was not pasted': `include modules/*.conf; ${http(REGEX_MAP)}`,
      'a named capture that is not used': http(`${REGEX_MAP} server { server_name ~^(?<s>a)$; return 200 $m; }`),
      'no capture in the included files':
        '# configuration file /n/nginx.conf:\nhttp { map $arg_a $m { ~^a 1; } include /n/a.conf; }\n# configuration file /n/a.conf:\nserver { return 200 $m; }',
      'a map without a regex': http('map $arg_a $m { a 1; } server { location ~ ^/(a)$ { return 200 $1; } }'),
    },
  },
  'content-length-variable-chunked': {
    match: {
      'in set': http('server { set $a $content_length; }'),
      'in if': 'if ($content_length) { return 403; }',
      'in fastcgi_param and in a map': http(`map $content_length $a { default 1; } ${PARAM}`),
      'in proxy_set_header': http('server { location / { proxy_pass http://b; proxy_set_header A $content_length; } }'),
      'a lone fastcgi_param': 'fastcgi_param CONTENT_LENGTH $content_length;',
      'fastcgi_param in a server without http': PARAM,
      'an include that was not pasted': http(`include conf.d/*.conf; ${PARAM}`),
      auth_request: http(`auth_request /a; ${PARAM}`),
      mirror: http(`mirror /a; ${PARAM}`),
      ssi: http(`ssi on; ${PARAM}`),
      add_before_body: http(`add_before_body /a; ${PARAM}`),
      'fastcgi_request_buffering off': http(`fastcgi_request_buffering off; ${PARAM}`),
    },
    not: {
      'only fastcgi_param': http(PARAM),
      'only uwsgi_param, scgi_param and log_format': http(
        'log_format a $content_length; server { location / { uwsgi_param A $content_length; } location /b { scgi_param A ${content_length}; } }',
      ),
      'the early readers turned off': http(`auth_request off; mirror off; ssi off; fastcgi_request_buffering on; ${PARAM}`),
      'another variable': 'set $a $content_length_b;',
    },
  },
  'rewrite-overlapping-captures': {
    match: {
      'a group in a group': 'rewrite ^/((a)b)$ /$1$2;',
      'a group in a group, through (?:': 'rewrite ^/(a(?:b(c))?)$ /$1/$2 last;',
      'a lookahead': 'rewrite ^/(?=(.*))(.*)$ /$1$2;',
      'named groups': 'rewrite ^/(?<a>.(?<b>.*))$ /$1$2;',
      'after an escaped parenthesis': String.raw`rewrite ^/\((a(b))$ /$1$2;`,
      'after a class with a bracket': 'rewrite "^/[]a](b(c))$" /$1$2;',
      'after a negated class with a bracket': 'rewrite "^/[^]a](b(c))$" /$1$2;',
      'after a class with a POSIX name': 'rewrite "^/[[:alpha:](](b(c))$" /$1$2;',
      'after a class with an escaped bracket': String.raw`rewrite "^/[\]](b(c))$" /$1$2;`,
      'quoted text, which is not read': String.raw`rewrite "^/\Q[\E(b(c))$" /$1$2;`,
    },
    not: {
      'groups next to each other': 'rewrite ^/(.*)/(.*)$ /$2/$1;',
      'groups next to each other in (?:': 'rewrite ^/(?:(a)/(b))$ /$1$2 last;',
      '(?: in a group': 'rewrite ^/((?:a|b)c)/(d)$ /$1$2;',
      'a parenthesis in a class': 'rewrite "^/([(]a)/(b[)(])$" /$1$2;',
      'an escaped parenthesis in a group': String.raw`rewrite ^/(\(a\))/(b)$ /$1$2;`,
      'one capture of a group in a group': 'rewrite ^/((a)b)$ /$1;',
    },
  },
  'split-clients-sum-100': {
    match: {
      'two halves': split('50% a; 50% b;'),
      'one share': split('100% a;'),
      'two decimals': split('33.33% a; 33.33% b; 33.34% c;'),
      'shares that floating point does not add up to 100': split('0.1% a; 0.2% b; 0.7% c; 99% d;'),
      'one decimal and none': split('0.5% a; 99.5% b; '),
      'in http, next to another one': http(`${split('50% a; * b;')} split_clients $uri $w { 20.00% a; 80% b; }`),
      'in stream': `stream { ${split('50% a; 50% b;')} }`,
    },
    not: {
      'a star': split('50% a; * b;'),
      'less than 100%': split('50% a; 49.99% b;'),
      'two blocks that add up to 100% together': `${split('50% a; * b;')} split_clients $uri $w { 50% a; }`,
    },
  },
  'cookie-comma-separator': cookies,
  'cookie-without-name': cookies,
  'proxy-protocol-tlv-variables': {
    match: {
      'without braces': 'return 200 $proxy_protocol_tlv_alpn;',
      'in braces': 'return 200 "${proxy_protocol_tlv_alpn}a";',
    },
    not: { 'another variable': 'return 200 $proxy_protocol_addr;' },
  },
}

describe.each(Object.entries(cases))('%s', (id, { match, not }) => {
  const listed = (conf: string) => {
    const { directives, errors } = readConfig(conf, parse)
    expect(errors).toEqual([])
    return changes.filter((c) => matches(c.condition, directives)).map((c) => c.id)
  }
  it.each(Object.entries(match))('matches: %s', (_, conf) => expect(listed(conf)).toContain(id))
  it.each(Object.entries(not))('does not match: %s', (_, conf) => expect(listed(conf)).not.toContain(id))
})
