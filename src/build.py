t=open('index.template.html').read()
rep={'/*CSS*/':open('app.css').read(),'/*SVGCSS*/':open('svg.css').read(),'/*DATA*/':open('../data/planner-data.js').read(),'/*CORE*/':open('core.js').read(),'/*UI*/':open('ui.js').read()}
for k,v in rep.items(): t=t.replace(k,v,1)
import os;os.makedirs('..',exist_ok=True)
open('../index.html','w').write(t);print(len(t))
