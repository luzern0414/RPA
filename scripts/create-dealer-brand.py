from pathlib import Path
from PIL import Image, ImageDraw
root=Path(__file__).resolve().parents[1];dest=root/'ui'
svg='''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect x="24" y="30" width="166" height="196" rx="38" fill="#a798d8"/><rect x="62" y="18" width="174" height="208" rx="38" fill="#376be6"/><path d="M100 66h42a62 62 0 0 1 0 124h-42V66zm28 28v68h14a34 34 0 0 0 0-68h-14z" fill="#fff" fill-rule="evenodd"/></svg>'''
(dest/'brand.svg').write_text(svg,encoding='utf-8')
scale=4;im=Image.new('RGBA',(256*scale,256*scale));d=ImageDraw.Draw(im)
def box(xy):return tuple(v*scale for v in xy)
d.rounded_rectangle(box((24,30,190,226)),radius=38*scale,fill='#a798d8')
d.rounded_rectangle(box((62,18,236,226)),radius=38*scale,fill='#376be6')
d.rectangle(box((100,66,142,190)),fill='white');d.ellipse(box((80,66,204,190)),fill='white');d.rectangle(box((80,66,99,190)),fill='#376be6')
d.ellipse(box((108,94,176,162)),fill='#376be6');d.rectangle(box((100,94,127,162)),fill='white');d.rectangle(box((128,94,142,162)),fill='#376be6')
im=im.resize((256,256),Image.Resampling.LANCZOS);im.save(dest/'brand.png');im.save(dest/'brand.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print('Dealer SVG, PNG and ICO generated')
