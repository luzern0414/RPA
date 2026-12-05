from pathlib import Path
import re
p=Path(__file__).resolve().parents[1]/'ui/index.html'
s=p.read_text(encoding='utf-8')
s=re.sub(r'<([a-z]+-[a-z-]+)(\s[^<>]*?)/>',lambda m:'<'+m[1]+m[2]+'></'+m[1]+'>',s)
p.write_text(s,encoding='utf-8')
