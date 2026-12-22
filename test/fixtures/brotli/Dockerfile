FROM nginx:1.30
RUN apt-get update -qq && apt-get install -y -qq git gcc make libpcre2-dev zlib1g-dev libbrotli-dev pkg-config curl >/dev/null
RUN cd /usr/src && curl -fsSL https://nginx.org/download/nginx-$NGINX_VERSION.tar.gz | tar xz && git clone -q --depth 1 https://github.com/google/ngx_brotli && git -C ngx_brotli log -1 --format='%H %cd' > /brotli-commit
RUN cd /usr/src/nginx-$NGINX_VERSION && mkdir -p ../ngx_brotli/deps/brotli/c ../ngx_brotli/deps/brotli/out && ln -s /usr/include ../ngx_brotli/deps/brotli/c/include && ./configure --with-compat --add-dynamic-module=../ngx_brotli >/dev/null && make -j2 modules >/dev/null && cp objs/ngx_http_brotli_*.so /etc/nginx/modules/
