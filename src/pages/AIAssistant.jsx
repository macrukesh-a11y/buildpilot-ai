import React, { useEffect, useRef, useState } from 'react';
import { get, post, del } from '../lib/api.js';
import { PageHead, useToast } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Markdown } from '../components/Markdown.jsx';

const FALLBACK_SUGGESTIONS = [
  'Show today’s summary',
  'Which tasks are overdue?',
  'How is Fraser Place progressing?',
  'How many people should we have?',
  'Where are we behind schedule?',
  'What is the current stock level?',
  'Draft a WhatsApp update for the client',
  'Generate a daily report',
];

export default function AIAssistant() {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [loadingHist, setLoadingHist] = useState(true);
  const [suggestions, setSuggestions] = useState(FALLBACK_SUGGESTIONS);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    get('/ai/history')
      .then((d) => setMessages((d.messages || []).map((m) => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        content: m.content,
        created_at: m.created_at,
      }))))
      .catch((e) => toast.error(e.message))
      .finally(() => setLoadingHist(false));
    get('/ai/suggestions')
      .then((d) => { if (d.suggestions?.length) setSuggestions(d.suggestions); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const send = async (text) => {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: q }, { role: 'assistant', content: null, loading: true }]);
    setBusy(true);
    try {
      const res = await post('/ai/chat', { message: q });
      setMessages((m) => [
        ...m.slice(0, -1),
        { role: 'assistant', content: res.reply, engine: res.engine, created_at: res.generated_at },
      ]);
    } catch (e) {
      setMessages((m) => [
        ...m.slice(0, -1),
        { role: 'assistant', content: `Sorry — I couldn’t answer that: ${e.message}. Try “help” for what I can do.`, error: true },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const clearHistory = async () => {
    try {
      await del('/ai/history');
      setMessages([]);
      toast.success('Conversation history cleared');
    } catch (e) { toast.error(e.message); }
  };

  const visible = showHistory ? messages : messages.slice(-14);

  return (
    <>
      <PageHead title="AI Assistant" sub="Deterministic analytics over your authorised records — answers cite their data sources and never invent figures."
        actions={
          <div className="row tight">
            <button className="btn secondary sm" onClick={() => setShowHistory((s) => !s)}>
              <Icon name="history" size={13} /> {showHistory ? 'Recent only' : 'Full history'}
            </button>
            <button className="btn ghost sm" onClick={clearHistory}><Icon name="trash" size={13} /> Clear</button>
          </div>
        } />

      <div className="card" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 250px)', minHeight: 430 }}>
        <div style={{ flex: 1, overflowY: 'auto', padding: '6px 4px' }}>
          {loadingHist && <div className="page-loading"><div className="spinner" /><div className="small">Loading conversation…</div></div>}

          {!loadingHist && messages.length === 0 && (
            <div className="col" style={{ gap: 14, alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
              <div style={{ width: 56, height: 56, borderRadius: 16, background: 'linear-gradient(135deg,#0ea5e9,#6366f1)', display: 'grid', placeItems: 'center' }}>
                <Icon name="spark" size={28} color="#fff" />
              </div>
              <div>
                <div className="t">Ask BuildPilot AI</div>
                <div className="d">Queries only records you are authorised to see, per your role.</div>
              </div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'center', maxWidth: 560 }}>
                {suggestions.slice(0, 6).map((s) => (
                  <button key={s} className="btn secondary sm" onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            </div>
          )}

          {visible.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.role === 'user' ? (
                <div className="bubble">{m.content}</div>
              ) : m.loading ? (
                <div className="bubble assistant">
                  <span className="thinking"><i />Thinking<i /><i /></span>
                </div>
              ) : (
                <div className="bubble assistant">
                  <Markdown text={m.content} />
                  {m.error && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 8 }}>This answer failed.</div>}
                  {!m.error && m.engine && <div className="sources">Engine: {m.engine} · local analytics, no external AI services</div>}
                </div>
              )}
            </div>
          ))}

          {busy && (
            <div className="msg assistant">
              <div className="bubble assistant">
                <span className="thinking"><i />Thinking<i /><i /></span>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form className="row" style={{ gap: 9, marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 12 }}
          onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input
            ref={inputRef}
            className="input"
            style={{ flex: 1 }}
            placeholder='Ask anything — e.g. "Show today’s summary" or "Which tasks are overdue?"'
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            maxLength={2000}
          />
          <button className="btn primary" type="submit" disabled={busy || !input.trim()}>
            <Icon name="send" size={14} /> {busy ? '…' : 'Send'}
          </button>
        </form>
        <div className="small muted" style={{ marginTop: 8 }}>
          This assistant is a deterministic analytics engine running entirely in your workspace — it does not call external AI services, so there are no API fees.
          Figures labelled <strong>ESTIMATE</strong> or <strong>ASSUMPTION</strong> are calculated projections, not measurements. Every answer lists its sources.
        </div>
      </div>
    </>
  );
}
