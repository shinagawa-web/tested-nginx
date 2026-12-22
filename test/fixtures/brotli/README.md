# What nginx says of brotli directives

`nginx-t.json` holds 193 configurations and what `nginx -t` said of each: nginx 1.30.9 with
[google/ngx_brotli](https://github.com/google/ngx_brotli) at commit `53e0fb55`, both of its modules built as `.so` files.
`test/brotli.test.ts` compares `src/brotli.ts` with it.

To run it again, from the root of the repository:

```sh
docker build -t tested-nginx-brotli test/fixtures/brotli
docker run --rm tested-nginx-brotli sh -c 'nginx -v; cat /brotli-commit'
python3 test/fixtures/brotli/run.py > results.json
```

The Dockerfile takes the newest nginx 1.30 image and the newest commit of the module: the second command says which ones they were.
`run.py` writes the configurations to `~/tested-nginx-brotli/cases`, which Docker must be able to mount.

`run.py` prints the raw output of nginx (`exit` and `out`). `nginx-t.json` keeps only the message and line of the error (`error`, or
`null`) and of each warning (`warnings`).
