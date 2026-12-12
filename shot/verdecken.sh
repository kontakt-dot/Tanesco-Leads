# Schritt für peek.mjs: verdeckt jede E-Mail-Adresse im sichtbaren Text durch „<mail>“.
# Einbinden mit  . ./verdecken.sh  und als letzten Schritt anhängen:  "…;;$MASK"
# (Eingabefelder sind kein Text – dort vorher nur erfundene Werte eintragen.)
MASK="eval:(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,c=0;while((n=w.nextNode())){if(/@/.test(n.nodeValue)){n.nodeValue=n.nodeValue.replace(/[^\s@<>]+@[^\s@<>]+/g,'<mail>');c++;}}return c;})()"
