import json,os,subprocess,sys
C=[]
def add(name,conf): C.append((name,conf))
L='load_module modules/ngx_http_brotli_filter_module.so;\nload_module modules/ngx_http_brotli_static_module.so;\n'
H=lambda b:f'{L}events {{}}\nhttp {{\n{b}\n}}\n'
D={'brotli':['on','off','ON','Off','yes','1','"on"','$x','','on off'],
 'brotli_static':['on','off','always','Always','yes','$x','','on on'],
 'brotli_comp_level':['0','11','12','20','-1','a','6k','06','$x','','1 2','99999999999999999999'],
 'brotli_window':['1k','2k','512k','16m','32m','512K','1M','1024','3k','500k','0','-1','a','19','524288','1g','$x','','1k 1k','99999999999999999999'],
 'brotli_min_length':['0','20','1k','1M','1g','-1','a','1kk','k','$x','','1 2','99999999999999999999'],
 'brotli_buffers':['16 8k','16 8K','32 4','0 8k','16 0','a 8k','16 a','16','','1 2 3','-1 8k','4 1g'],
 'brotli_types':['*','text/plain','text/plain text/css','text/html','text/plain text/plain','x','','$x','"text/plain; charset=utf-8"','TEXT/HTML','* text/css']}
ok={'brotli':'on','brotli_static':'on','brotli_comp_level':'6','brotli_window':'512k','brotli_min_length':'20','brotli_buffers':'16 8k','brotli_types':'text/css'}
for d,vs in D.items():
  for v in vs: add(f'value {d} {v}',H(f'{d} {v};'))
  o=f'{d} {ok[d]};'
  add(f'main {d}',f'{L}{o}\nevents {{}}\nhttp {{\n}}\n')
  add(f'events {d}',f'{L}events {{\n{o}\n}}\nhttp {{\n}}\n')
  add(f'stream {d}',f'{L}events {{}}\nstream {{\n{o}\n}}\n')
  for n,b in {'server':'server {\n%s\n}','location':'server {\nlocation / {\n%s\n}\n}','location-if':'server {\nlocation / {\nif ($uri) {\n%s\n}\n}\n}','server-if':'server {\nif ($uri) {\n%s\n}\n}','limit_except':'server {\nlocation / {\nlimit_except GET {\n%s\n}\n}\n}','upstream':'upstream u {\nserver 127.0.0.1;\n%s\n}','types':'types {\n%s\n}','map':'map $uri $m {\n%s\n}'}.items(): add(f'{n} {d}',H(b%o))
  add(f'twice {d}',H(o+'\n'+o)); add(f'block {d}',H(o[:-1]+' {\n}'))
  add(f'levels {d}',H(o+'\nserver {\n'+o+'\n}'))
add('wrong place and value',L+'events {\nbrotli yes;\n}\nhttp {\n}\n')
add('two errors',H('brotli_comp_level 20;\nbrotli yes;'))
add('brotli error after nginx error',H('gzip yes;\nbrotli yes;'))
add('brotli error before nginx error',H('brotli yes;\ngzip yes;'))
add('brotli error before missing setting',H('brotli yes;\nserver {\nlisten 443 ssl;\n}'))
add('only filter, static used','load_module modules/ngx_http_brotli_filter_module.so;\nevents {}\nhttp {\nbrotli_static on;\n}\n')
add('only static, filter used','load_module modules/ngx_http_brotli_static_module.so;\nevents {}\nhttp {\nbrotli on;\n}\n')
add('none loaded','events {}\nhttp {\nbrotli on;\n}\n')
add('loaded twice',L+L+'events {}\nhttp {\nbrotli on;\n}\n')
d=os.path.expanduser('~/tested-nginx-brotli/cases'); os.makedirs(d,exist_ok=True)
for i,(n,c) in enumerate(C): open(f'{d}/{i}.conf','w').write(c)
p=subprocess.run(['docker','run','--rm','-v',d+':/c:ro','tested-nginx-brotli','sh','-c','i=0; while [ -f /c/$i.conf ]; do cp /c/$i.conf /etc/nginx/nginx.conf; echo "@@ $i"; nginx -t 2>&1; echo "exit $?"; i=$((i+1)); done'],capture_output=True,text=True)
out=[]
for part in p.stdout.split('@@ ')[1:]:
  l=part.strip().split('\n'); i=int(l[0]); out.append(dict(name=C[i][0],conf=C[i][1],exit=int(l[-1].split()[1]),out=[x for x in l[1:-1] if 'syntax is ok' not in x and ' test ' not in x]))
json.dump(out,sys.stdout,indent=1)
