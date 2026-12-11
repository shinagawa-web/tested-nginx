export const css = `:root{color-scheme:light;--radius:.625rem;--background:oklch(1 0 0);--foreground:oklch(.145 0 0);--card:oklch(1 0 0);--muted:oklch(.97 0 0);--muted-foreground:oklch(.556 0 0);--accent:oklch(.97 0 0);--border:oklch(.922 0 0);--input:oklch(.922 0 0);--ring:oklch(.708 0 0);--primary:oklch(.205 0 0);--primary-foreground:oklch(.985 0 0);--added:oklch(.527 .154 150.069);--added-bg:oklch(.982 .018 155.826);--changed:oklch(.553 .195 38.402);--changed-bg:oklch(.98 .016 73.684);--removed:oklch(.505 .213 27.518);--removed-bg:oklch(.971 .013 17.38);--link:oklch(.546 .245 262.881);--space-1:.25rem;--space-2:.5rem;--space-3:.75rem;--space-4:1rem;--space-6:1.5rem;--space-8:2rem;--space-10:2.5rem;--space-12:3rem;--space-16:4rem;--text-xs:.75rem;--text-sm:.875rem;--text-base:1rem;--text-lg:1.125rem;--text-xl:1.25rem;--text-3xl:1.875rem;--font-sans:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Hiragino Sans","Noto Sans JP",Helvetica,Arial,sans-serif;--font-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--background);color:var(--foreground);font:var(--text-base)/1.7 var(--font-sans);-webkit-font-smoothing:antialiased;overflow-x:clip;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column}
:lang(ja){word-break:auto-phrase;line-break:strict}
a{color:var(--link);text-decoration-thickness:1px;text-underline-offset:3px}
.wrap{max-width:56rem;margin:0 auto;padding-inline:max(5vw,var(--space-6))}
header .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-1) var(--space-6);padding-top:var(--space-6);padding-bottom:0}
.crumb{margin-right:auto;color:var(--muted-foreground);overflow-wrap:anywhere}
.crumb a{color:var(--foreground);text-decoration:none}
.brand{font-weight:600;letter-spacing:-.01em}
a.lang{background:var(--muted);border-radius:calc(var(--radius) - 2px);padding:var(--space-1) var(--space-3);color:var(--foreground);font-size:var(--text-sm);font-weight:500;text-decoration:none}
a.lang:hover{background:var(--border)}
header{padding-bottom:var(--space-4);border-bottom:1px solid var(--border)}
header .l2{padding-top:var(--space-4);padding-bottom:0}
nav{display:inline-flex;max-width:100%;flex-wrap:wrap;gap:var(--space-1);align-items:center;background:var(--muted);border-radius:var(--radius);padding:var(--space-1)}
nav a{color:var(--muted-foreground);text-decoration:none;padding:var(--space-1) var(--space-3);font-size:var(--text-sm);font-weight:500;border-radius:calc(var(--radius) - 4px)}
nav a[aria-current=page]{color:var(--foreground);background:var(--background);box-shadow:0 1px 2px oklch(0 0 0/.06)}
main{flex:1 0 auto;width:100%;padding:var(--space-10) 0 var(--space-16);overflow-wrap:break-word}
h1{font-size:clamp(1.5rem,3.4vw,var(--text-3xl));line-height:1.25;font-weight:600;letter-spacing:-.02em;margin:0 0 var(--space-4);text-wrap:pretty}
h2{font-size:var(--text-xl);font-weight:600;letter-spacing:-.01em;line-height:1.4;margin:var(--space-12) 0 var(--space-3)}
p{margin:0 0 var(--space-4)}
.sub{color:var(--muted-foreground)}
code,pre{font-family:var(--font-mono);font-size:var(--text-sm)}
code{background:var(--muted);padding:.1em .35em;border-radius:calc(var(--radius) - 6px)}
code.nw{white-space:nowrap}
a code,.facts a code,blockquote a code{background:none;padding:0;border-radius:0}
h1 code{font-size:.85em}
pre{margin:0;background:var(--muted);padding:var(--space-3) var(--space-4);border-radius:calc(var(--radius) - 2px);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:var(--text-sm)}
th,td{border-bottom:1px solid var(--border);padding:var(--space-3) var(--space-4);text-align:left;vertical-align:top;text-wrap:pretty}
th:first-child,td:first-child{padding-left:0}
th:last-child,td:last-child{padding-right:0}
th{color:var(--muted-foreground);font-weight:500;font-size:var(--text-sm)}
tbody tr:last-child td{border-bottom:0}
td.v{white-space:nowrap;font-family:var(--font-mono);font-size:var(--text-sm);width:1%}
.facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--space-2) var(--space-6);margin:var(--space-6) 0 var(--space-4);padding:var(--space-4) var(--space-6);background:var(--muted);border-radius:var(--radius)}
.facts dt{color:var(--muted-foreground);font-size:var(--text-sm)}
.facts dd{margin:0;min-width:0}
.facts code.nw{white-space:normal;overflow-wrap:anywhere}
.facts code{background:var(--background)}
.facts ol{margin:0;padding-left:1.2em}
.k{display:inline-block;font-size:var(--text-xs);font-weight:500;line-height:1.5;border-radius:9999px;padding:.125rem var(--space-2);white-space:nowrap}
.k-added{color:var(--added);background:var(--added-bg)}.k-changed{color:var(--changed);background:var(--changed-bg)}.k-removed{color:var(--removed);background:var(--removed-bg)}
.diff .add{color:var(--added);font-weight:600}.diff .del{color:var(--removed)}
.ex{background:var(--muted);border-radius:var(--radius);padding:var(--space-2) var(--space-6) var(--space-6);margin-top:var(--space-10)}
.ex h3{font-size:var(--text-sm);font-weight:600;color:var(--muted-foreground);margin:var(--space-6) 0 var(--space-2)}
.ex pre{background:var(--background)}
.rq{background:var(--background);padding:var(--space-3) var(--space-4);border-radius:calc(var(--radius) - 2px);font-family:var(--font-mono);font-size:var(--text-sm);line-height:1.6}
.rl{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:var(--space-3);min-height:1.6em}
.rt{white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.rn,.rh{font-family:var(--font-sans);font-size:var(--text-xs);color:var(--muted-foreground);user-select:none}
.rp{border-left:2px solid var(--border);padding-left:var(--space-3);margin:var(--space-2) 0}
.rh{margin-bottom:var(--space-1)}
.sides{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--space-3) var(--space-4);align-items:start}
.side{display:contents}
.side h4{font-size:var(--text-sm);font-weight:500;margin:0;padding-top:var(--space-3);white-space:nowrap;color:var(--muted-foreground)}
.side.after h4{color:var(--foreground)}
blockquote{margin:0;padding:var(--space-3) var(--space-4);background:var(--muted);border-radius:calc(var(--radius) - 2px);color:var(--foreground)}
blockquote code{background:var(--background)}
.small{font-size:var(--text-sm);color:var(--muted-foreground)}
.later{color:var(--muted-foreground)}
.later h2{font-size:var(--text-lg);font-weight:500}
.later b{font-weight:500}
.tag{display:inline-block;vertical-align:middle;margin-left:var(--space-2);padding:0 var(--space-2);border:1px solid var(--border);border-radius:calc(var(--radius) - 4px);font-size:var(--text-xs);font-weight:500;line-height:1.6;letter-spacing:0}
label{display:block;font-size:var(--text-sm);font-weight:500;margin-bottom:var(--space-2)}
select,input,textarea{font:inherit;font-size:var(--text-base);color:var(--foreground);background:var(--background);border:1px solid var(--input);border-radius:calc(var(--radius) - 2px);padding:var(--space-2) var(--space-3);box-shadow:0 1px 2px oklch(0 0 0/.04)}
select,input{height:var(--space-10);padding-block:0;max-width:100%}
input[type=search]{width:100%}
textarea{width:100%;min-height:12rem;font-family:var(--font-mono);font-size:var(--text-sm);resize:vertical;background:var(--muted);border-color:transparent;box-shadow:none}
textarea.over{border-color:var(--ring);outline:2px solid var(--ring);outline-offset:2px}
.row{display:flex;flex-wrap:wrap;gap:var(--space-4);align-items:end}
.btn{display:inline-flex;align-items:center;min-height:var(--space-10);padding:var(--space-2) var(--space-4);border:0;border-radius:calc(var(--radius) - 2px);background:var(--primary);color:var(--primary-foreground);text-decoration:none;font-size:var(--text-sm);font-weight:500;gap:.35em}
.btn code{background:none;padding:0;color:inherit}
.btn:hover{background:oklch(.205 0 0/.9)}
button.btn{font:inherit;font-size:var(--text-sm);font-weight:500;cursor:pointer;background:var(--muted);color:var(--foreground)}
button.btn:hover{background:var(--border)}
details summary{cursor:pointer;color:var(--muted-foreground);margin-top:var(--space-4)}
ul.plain{margin:var(--space-2) 0 0;padding-left:1.1em}
ul.plain li{margin-bottom:var(--space-2)}
select:focus-visible,input:focus-visible,textarea:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
footer{border-top:1px solid var(--border);padding:var(--space-4) 0 var(--space-6);font-size:var(--text-xs);color:var(--muted-foreground)}
footer p{margin:0 0 var(--space-1)}
footer a{color:inherit}
@media(max-width:700px){.sides{grid-template-columns:minmax(0,1fr)}.side h4{padding-top:0}code.nw{white-space:normal}.facts{grid-template-columns:minmax(0,1fr);padding:var(--space-4)}.ex{padding:var(--space-2) var(--space-4) var(--space-4)}}
`
