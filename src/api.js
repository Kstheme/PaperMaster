let session;

export async function api(path, { method = 'GET', json, body, headers, blob, signal, onProgress } = {}) {
  const getSession = async () => {
    const response = await fetch('/api/session');
    if (!response.ok) throw new Error('无法连接本地服务。');
    return (await response.json()).token;
  };
  if (!session) session = getSession().catch(error => { session = null; throw error; });
  const response = await fetch('/api/' + path, {
    method, headers: { 'X-PaperMaster-Session': await session, ...(json !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: json !== undefined ? JSON.stringify(json) : body, signal,
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    if (response.status === 403) session = null;
    throw Object.assign(new Error(details?.error || '本地服务请求失败。'), { code: details?.code });
  }
  if (onProgress) return methodDraft(response, onProgress);
  return blob ? response.blob() : response.json();
}

async function methodDraft(response, onProgress) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  let draft;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + value).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === 'progress') onProgress(event);
        if (event.type === 'result') draft = event.draft;
        if (event.type === 'error') throw Object.assign(new Error(event.error), { code: event.code });
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (pending || !draft) throw new Error('候选生成连接已中断，请重试。');
  return draft;
}

export function download(blob, name) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name.replace(/[\\/:*?"<>|]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 3000);
}

export const markdownBlob = value => new Blob([value], { type: 'text/markdown;charset=utf-8' });
