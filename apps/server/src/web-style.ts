export const css = `
:root{font:14px/1.45 var(--body)}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--canvas);color:var(--ink)}
a{color:var(--link)}
h1,h2,h3,p{margin:0}h1,h2,h3{font-family:var(--body);font-weight:600}
h1{font-size:1.17rem;letter-spacing:-.025em}
h2{font-size:clamp(1.715rem,3vw,2rem);letter-spacing:-.02em;line-height:1.28;margin-bottom:1rem}
h3{font-size:1rem;margin:1.35rem 0 .65rem}
p{margin:.4rem 0;color:var(--muted)}
header{background:var(--surface);border-bottom:1px solid var(--line)}
header>div,main{max-width:1050px;margin:auto;padding:1.1rem 1.4rem}
header>div{display:flex;justify-content:space-between;align-items:center;gap:1rem}
header p{margin:0;font-size:.85rem;text-align:right}
.wordmark{display:flex;align-items:center;gap:.65rem}
.wordmark img{width:32px;height:32px}
main{padding-top:1.6rem}
#login,main>section,#shared{border:1px solid var(--line);background:var(--surface);border-radius:10px}
#login,main>section{padding:1.3rem;margin:auto;max-width:600px}
#shared{display:grid;grid-template-columns:11rem minmax(0,1fr);min-height:420px;overflow:hidden}
#shared nav{padding:1rem .7rem;background:var(--subtle);border-right:1px solid var(--line)}
#shared nav a{display:block;text-decoration:none;border-radius:6px;padding:.6rem .75rem;color:var(--ink);font-weight:590}
#shared nav a[aria-current=page],#shared nav a:hover{color:var(--link);background:var(--selected)}
.panes{padding:1.55rem clamp(1rem,4vw,2.25rem)}
form{display:grid;gap:.9rem;max-width:540px}
label{display:grid;gap:.25rem;font-weight:580}
.check{display:flex;align-items:center}
input,textarea,select,button{font:inherit}
input:not([type=checkbox]),textarea,select{width:100%;padding:.55rem .65rem;border:1px solid var(--control);border-radius:6px;background:var(--surface);color:var(--ink)}
button,.primary-link{min-height:44px;justify-self:start;padding:.5rem .85rem;border:1px solid var(--primary);border-radius:6px;background:var(--primary);color:var(--on-primary);cursor:pointer;font-weight:620}
button:not(.quiet):hover,.primary-link:hover{background:var(--hover)}
button.quiet{background:transparent;color:var(--primary)}
.primary-link{display:inline-flex;align-items:center;text-decoration:none}
button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
.actions,.item{display:flex;gap:.55rem;align-items:center;flex-wrap:wrap}
.item{padding:.7rem 0;border-bottom:1px solid var(--line)}
.item strong{margin-right:auto;overflow-wrap:anywhere}
#tasks article{border:1px solid var(--line);border-radius:10px;padding:.75rem .9rem;margin:.6rem 0}
#tasks article.waiting{background:var(--attention-tint)}
#tasks article.waiting .task-state{color:var(--attention)}
#tasks article.completed .task-state{color:var(--success)}
#tasks article.failed .task-state{color:var(--error)}
#tasks article.queued .task-state,#tasks article.running .task-state{color:var(--info)}
input[name=code]{font-family:var(--mono);font-variant-numeric:tabular-nums}
.task-state{font-size:.81rem;font-weight:660}
.hold{touch-action:none;user-select:none;-webkit-user-select:none}
.reply{display:flex;align-items:end;gap:.55rem;margin:.6rem 0;flex-wrap:wrap}
#connection{margin-top:.8rem}
#error{color:var(--error)}
@media(max-width:650px){header>div,main{padding:.9rem}#shared{grid-template-columns:minmax(0,1fr)}#shared nav{display:flex;flex-wrap:wrap;gap:.2rem;border-right:0;border-bottom:1px solid var(--line);padding:.5rem}#shared nav a{padding:.45rem .62rem}.panes{padding:1rem}}
`;
