# CI test: start the bundled llama-server with a tiny model and ask for JSON (same request shape as the app).
import json, subprocess, sys, time, urllib.request, os
binp, model = sys.argv[1], sys.argv[2]
p = subprocess.Popen([binp, '-m', model, '-c', '2048', '--host', '127.0.0.1', '--port', '8833', '-np', '1', '-t', '2', '--no-webui', '-ngl', '0'])
try:
    for i in range(240):
        try:
            if urllib.request.urlopen('http://127.0.0.1:8833/health', timeout=2).status == 200: break
        except Exception: pass
        if p.poll() is not None: sys.exit('server exited %s' % p.returncode)
        time.sleep(1)
    body = {'messages': [{'role': 'system', 'content': 'Reply only with JSON.'},
                         {'role': 'user', 'content': 'Fix the Czech text and return {"fixes":[{"id":"1.1","text":"..."}]}. Text 1.1: "dneska vam ukazu jak natacet na mobil"'}],
            'max_tokens': 200, 'temperature': 0.2, 'response_format': {'type': 'json_object'}}
    t = time.time()
    r = urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8833/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'}), timeout=300)
    txt = json.load(r)['choices'][0]['message']['content']
    print('reply in %.1fs:' % (time.time() - t), txt)
    j = json.loads(txt); print('JSON OK, keys:', list(j))
finally:
    p.terminate()
