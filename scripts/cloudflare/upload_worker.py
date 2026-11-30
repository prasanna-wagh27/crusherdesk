import sys, json, requests
acct="92e7641581afc5bfcff466c427f96c3d"
w=open(sys.argv[1],"rb").read()
files=[("manifest",(None,"{}")),("branch",(None,"main")),("_worker.js",("_worker.js",w,"application/javascript"))]
r=requests.post(f"https://api.cloudflare.com/client/v4/accounts/{acct}/pages/projects/crusherdesk/deployments",files=files)
d=r.json();print(r.status_code,d.get("success"),d.get("errors"));res=d.get("result") or {};print(res.get("id"),res.get("url"))
