"""Build an isolated US QR service from explicit, non-secret source dependencies."""
import argparse,json,re,shutil
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('--output',type=Path,required=True)
parser.add_argument('--source',type=Path,default=Path(__file__).resolve().parents[1]/'functions')
args=parser.parse_args();source=args.source.resolve();output=args.output.resolve();output.mkdir(parents=True,exist_ok=True)
pending=['usQrCheckoutServer.js','qrCheckoutProfile.mjs','receiptPageProfile.mjs'];copied=set()
while pending:
 name=pending.pop()
 if name in copied:continue
 current=(source/name).resolve()
 if not current.is_relative_to(source) or not current.is_file() or current.suffix not in ['.js','.mjs','.cjs'] or any(x in current.name.lower() for x in ['credential','serviceaccount','.test.']):raise RuntimeError('Unexpected dependency '+name)
 copied.add(name);target=output/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(current,target)
 for ref in re.findall(r'(?:require|import)\([\x22\x27](\.[^\x22\x27]+)[\x22\x27]\)',current.read_text()):
  dependency=Path(name).parent/ref
  pending.append(str(dependency if dependency.suffix else Path(str(dependency)+'.js')))
for old in output.iterdir():
 if old.is_file() and old.suffix in ['.js','.mjs','.cjs'] and old.name not in copied:old.unlink()
for name in ['chargerent-receipt-logo.png','chargedrops-receipt-logo.png']:
 target=output/'assets'/name;target.parent.mkdir(exist_ok=True);shutil.copy2(source/'assets'/name,target)
deps={name:json.loads((source/'node_modules'/name/'package.json').read_text())['version'] for name in ['firebase-admin','google-auth-library','mqtt','stripe','nodemailer']}
deps['nodemailer']='10.6.1'
(output/'package.json').write_text(json.dumps({'name':'chargerent-us-qr-checkout','version':'1.0.0','private':True,'main':'usQrCheckoutServer.js','scripts':{'start':'node usQrCheckoutServer.js'},'engines':{'node':'>=22'},'dependencies':deps},indent=2)+'\n')
(output/'Dockerfile').write_text('FROM node:24-bookworm-slim\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev --ignore-scripts && npm cache clean --force\nCOPY . .\nENV NODE_ENV=production MOBILE_CHECKOUT_HOST=0.0.0.0\nCMD ["node", "usQrCheckoutServer.js"]\n')
for name in ['.dockerignore','.gcloudignore']:(output/name).write_text('node_modules/\n.git/\n.env*\n*.test.*\n')
print(json.dumps({'sourceModules':len(copied),'output':str(output),'dependencies':deps}))
