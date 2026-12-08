export const css = `:root{color-scheme:light;--bg:#fff;--ink:#1b1f23;--mute:#5f6670;--line:#d9dde2;--soft:#f5f6f8;--red:#b42318;--orange:#b54708;--green:#1a7f37;--new:#3d434a;--link:#0b57d0}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Hiragino Sans","Noto Sans JP",Helvetica,Arial,sans-serif;overflow-x:clip}
:lang(ja){word-break:auto-phrase;line-break:strict}
a{color:var(--link)}
.wrap{max-width:960px;margin:0 auto;padding:0 max(4vw,16px)}
.note{background:var(--soft);border-bottom:1px solid var(--line);font-size:13px;color:var(--mute);padding:6px 0}
header{border-bottom:1px solid var(--line)}
header .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:4px 20px;padding-top:12px;padding-bottom:12px}
.crumb{margin-right:auto;color:var(--mute);overflow-wrap:anywhere}
.crumb a{color:var(--ink);text-decoration:none}
.brand{font-weight:700}
a.lang{border:1px solid var(--line);border-radius:4px;padding:4px 8px;color:var(--ink);font-size:14px;text-decoration:none}
header .l2{padding-top:0;padding-bottom:8px}
nav{display:flex;flex-wrap:wrap;gap:2px 16px;align-items:center}
nav a{color:var(--mute);text-decoration:none;padding:2px 0;font-size:14px}
nav a[aria-current=page]{color:var(--ink);text-decoration:underline;text-underline-offset:5px}
main{padding:28px 0 48px}
h1{font-size:clamp(24px,3.4vw,32px);line-height:1.3;margin:0 0 10px;text-wrap:pretty}
h2{font-size:18px;margin:32px 0 8px}
p{margin:0 0 12px}
.sub{color:var(--mute)}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px}
code{background:var(--soft);padding:1px 4px;border-radius:3px}
code.nw{white-space:nowrap}
h1 code{font-size:.85em}
pre{margin:0;background:var(--soft);padding:10px 12px;border-radius:4px;white-space:pre-wrap;overflow-wrap:anywhere}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top;text-wrap:pretty}
th{background:var(--soft);font-weight:600;font-size:14px}
td.v{white-space:nowrap;font-family:ui-monospace,Menlo,monospace;font-size:14px;width:1%}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0 0 8px}
.facts dt{color:var(--mute);font-size:14px}
.facts dd{margin:0}
.k{display:inline-block;font-size:12px;font-weight:600;border:1px solid currentColor;border-radius:3px;padding:0 6px;white-space:nowrap}
.k-added{color:var(--green)}.k-changed{color:var(--orange)}.k-removed{color:var(--red)}
.diff .add{color:var(--green);font-weight:600}.diff .del{color:var(--red)}
.ex{border:1px solid var(--line);border-radius:6px;padding:4px 16px 16px;margin-top:24px}
.ex h3{font-size:15px;margin:14px 0 6px}
.sides{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 14px;align-items:start}
.side{display:contents}
.side h4{font-size:14px;font-weight:600;margin:0;padding-top:10px;white-space:nowrap}
.side.after h4{color:var(--new)}
blockquote{margin:0;padding:8px 12px;border-left:3px solid var(--line);color:var(--ink)}
.small{font-size:13px;color:var(--mute)}
label{display:block;font-size:14px;font-weight:600;margin-bottom:4px}
select,input,textarea{font:inherit;font-size:16px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:8px 10px}
select,input{min-height:42px}
input[type=search]{width:100%}
textarea{width:100%;min-height:190px;font-family:ui-monospace,Menlo,monospace;font-size:14px;resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:end}
.btn{display:inline-block;min-height:42px;padding:9px 14px;border:1px solid var(--ink);border-radius:4px;color:var(--ink);text-decoration:none;font-size:15px}
button.btn{font:inherit;font-size:15px;background:var(--bg);cursor:pointer}
details summary{cursor:pointer;color:var(--mute);margin-top:14px}
ul.plain{margin:6px 0 0;padding-left:1.1em}
select:focus-visible,input:focus-visible,textarea:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--link);outline-offset:2px}
footer{border-top:1px solid var(--line);padding:18px 0 28px;font-size:13px;color:var(--mute)}
@media(max-width:700px){.sides{grid-template-columns:minmax(0,1fr)}.side h4{padding-top:0}code.nw{white-space:normal}.facts{grid-template-columns:minmax(0,1fr)}}
`
