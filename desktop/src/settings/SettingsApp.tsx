import React, { useEffect, useState } from "react";
import type { AuthStatus, ClientSettings, GatewayTestResult, ProviderTestResult, SubscriptionProvider } from "../shared/types";

const DEFAULT_HTTP = "http://127.0.0.1:9998";

const LLM_PRESETS = [
  { label: "DeepSeek", base_url: "https://api.deepseek.com/v1", model: "deepseek-flash" },
  { label: "OpenAI", base_url: "https://api.openai.com/v1", model: "gpt-4.1" },
  { label: "OpenRouter", base_url: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1" },
  { label: "알리바바 클라우드 Bailian (Qwen-VL)", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-vl-max" },
  { label: "Gemini (OpenAI 호환)", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  { label: "Ollama 로컬", base_url: "http://127.0.0.1:11434/v1", model: "qwen2.5vl:7b" },
];

const STT_MODEL_PRESETS = [
  { label: "OpenAI Whisper", model: "whisper-1" },
  { label: "GPT-4o Mini Transcribe", model: "gpt-4o-mini-transcribe" },
  { label: "Groq Whisper Turbo", model: "whisper-large-v3-turbo" },
  { label: "SenseVoiceSmall", model: "FunAudioLLM/SenseVoiceSmall" },
];

type TabKey = "llm" | "voice" | "safety";

/** How the agent reaches a model: a plan login (Claude / ChatGPT), an API key, or an inference gateway. */
type ConnMode = "claude" | "chatgpt" | "api" | "gateway";

const SUBSCRIPTIONS: Record<"claude" | "chatgpt", {
  provider: SubscriptionProvider;
  title: string;
  plan: string;
  cli: string;
  models: { value: string; label: string }[];
  note: string;
}> = {
  claude: {
    provider: "claude-code",
    title: "Claude 구독",
    plan: "Claude Pro · Max",
    cli: "Claude Code",
    models: [
      { value: "sonnet", label: "Sonnet — 기본, 속도와 정확도 균형" },
      { value: "opus", label: "Opus — 가장 정확, 느리고 사용량 큼" },
      { value: "haiku", label: "Haiku — 가장 빠르고 가벼움" },
    ],
    note: "사용량은 Claude 플랜의 Agent SDK 크레딧에서 차감됩니다.",
  },
  chatgpt: {
    provider: "codex",
    title: "ChatGPT 구독",
    plan: "ChatGPT Plus · Pro",
    cli: "Codex CLI",
    models: [{ value: "", label: "Codex 기본 모델" }],
    note: "사용량은 ChatGPT 플랜의 Codex 한도에서 차감됩니다. 스텝마다 Codex 기본 프롬프트(약 2만 토큰, 대부분 캐시)가 붙어 Claude보다 한도를 빨리 씁니다.",
  },
};

function modeFromSettings(s: ClientSettings): ConnMode {
  if (s.gateway_url) return "gateway";
  if (s.provider === "claude-code") return "claude";
  if (s.provider === "codex") return "chatgpt";
  return "api";
}

export function SettingsApp() {
  const [daemonHttp, setDaemonHttp] = useState(DEFAULT_HTTP);
  const [tab, setTab] = useState<TabKey>("llm");
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ClientSettings | null>(null);

  // LLM fields
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gpt-4.1");
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState("");
  const [testOk, setTestOk] = useState<boolean | null>(null);

  // Voice fields
  const [sttBaseUrl, setSttBaseUrl] = useState("");
  const [sttApiKey, setSttApiKey] = useState("");
  const [sttModel, setSttModel] = useState("whisper-1");
  const [voiceLang, setVoiceLang] = useState("");
  const [voiceAutoSend, setVoiceAutoSend] = useState(true);
  const [voiceTts, setVoiceTts] = useState(false);

  // Safety & Advanced fields
  const [policy, setPolicy] = useState<ClientSettings["policy"]>("balanced");
  const [takeoverGuard, setTakeoverGuard] = useState(true);
  const [focusGuard, setFocusGuard] = useState(true);
  const [focusGuardWindows, setFocusGuardWindows] = useState("");
  const [autoOverlay, setAutoOverlay] = useState(true);
  const [recordTrajectory, setRecordTrajectory] = useState(false);
  const [localFastCommands, setLocalFastCommands] = useState(true);
  const [connMode, setConnMode] = useState<ConnMode>("claude");
  const useGateway = connMode === "gateway";
  const [subModel, setSubModel] = useState<Record<"claude" | "chatgpt", string>>({ claude: "sonnet", chatgpt: "" });
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [loginMsg, setLoginMsg] = useState("");
  const [gatewayUrl, setGatewayUrl] = useState("");
  const [gatewayToken, setGatewayToken] = useState("");
  const [gatewayProfile, setGatewayProfile] = useState("auto");
  const [gwTesting, setGwTesting] = useState(false);
  const [gwTestMsg, setGwTestMsg] = useState("");
  const [gwTestOk, setGwTestOk] = useState<boolean | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [saveErr, setSaveErr] = useState(false);

  const hydrate = (s: ClientSettings) => {
    setSettings(s);
    setBaseUrl(s.base_url || s.effective_base_url || "https://api.openai.com/v1");
    setModel(s.model || s.effective_model || "gpt-4.1");
    setSttBaseUrl(s.stt_base_url || "");
    setSttModel(s.stt_model || s.effective_stt_model || "whisper-1");
    setVoiceLang(s.voice_lang || "");
    setVoiceAutoSend(s.voice_auto_send !== false);
    setVoiceTts(Boolean(s.voice_tts));
    setPolicy(s.policy || "balanced");
    setTakeoverGuard(s.takeover_guard !== false);
    setFocusGuard(s.focus_guard !== false);
    setFocusGuardWindows(s.focus_guard_windows || "");
    setAutoOverlay(s.auto_overlay !== false);
    setRecordTrajectory(Boolean(s.record_trajectory));
    setLocalFastCommands(s.local_fast_commands !== false);
    const mode = modeFromSettings(s);
    setConnMode(mode);
    if (mode === "claude" || mode === "chatgpt") {
      setSubModel((prev) => ({ ...prev, [mode]: s.model || s.effective_model || "" }));
    }
    setGatewayUrl(s.gateway_url || "");
    setGatewayProfile(s.gateway_profile || "auto");
  };

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const cfg = window.skydiveShell
          ? await window.skydiveShell.getConfig()
          : { daemonHttp: DEFAULT_HTTP };
        const httpBase = (cfg.daemonHttp || DEFAULT_HTTP).replace(/\/$/, "");
        if (!alive) return;
        setDaemonHttp(httpBase);
        const res = await fetch(`${httpBase}/api/settings`);
        if (res.ok) {
          const data = (await res.json()) as ClientSettings;
          if (alive) hydrate(data);
        }
      } catch {
        // ignore
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    return () => {
      alive = false;
    };
  }, []);

  const loadAuth = async (base = daemonHttp): Promise<AuthStatus | null> => {
    setAuthBusy(true);
    try {
      const res = await fetch(`${base}/api/auth/status`);
      const data = (await res.json()) as AuthStatus;
      setAuth(data);
      return data;
    } catch {
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    if (!loading && tab === "llm") void loadAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, tab, daemonHttp]);

  const handleLogin = async (provider: SubscriptionProvider) => {
    setLoginMsg("터미널에서 로그인 창을 여는 중...");
    try {
      const res = await fetch(`${daemonHttp}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!data.ok) {
        setLoginMsg(data.error || "로그인 창을 열지 못했습니다");
        return;
      }
      setLoginMsg("열린 터미널에서 브라우저 로그인을 마치면 자동으로 연결됩니다...");
      // Poll until the CLI reports a login (up to 3 minutes).
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => window.setTimeout(r, 3000));
        const next = await loadAuth();
        if (next?.[provider]?.logged_in) {
          setLoginMsg("로그인 완료 — 저장하면 바로 사용합니다");
          return;
        }
      }
      setLoginMsg("아직 로그인이 확인되지 않았습니다. 완료 후 '상태 새로고침'을 누르세요");
    } catch (err) {
      setLoginMsg(err instanceof Error ? err.message : "로그인 창을 열지 못했습니다");
    }
  };

  const handleTest = async () => {
    if (testing) return;
    setTesting(true);
    setTestOk(null);
    setTestMsg("연결을 테스트하고 모델 목록을 가져오는 중...");
    try {
      const res = await fetch(`${daemonHttp}/api/provider/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_url: baseUrl.trim(),
          api_key: apiKey.trim() || undefined,
        }),
      });
      const data = (await res.json()) as ProviderTestResult;
      setTestOk(Boolean(data.ok));
      if (data.ok) {
        setAvailableModels(data.models || []);
        setTestMsg(`연결 성공 · ${data.latency_ms} ms · 사용 가능한 모델 ${data.models.length}개`);
        if (!model.trim() && data.models.length > 0) {
          setModel(data.models[0]);
        }
      } else {
        setTestMsg(data.error || `연결 실패 (HTTP ${data.status})`);
      }
    } catch (err) {
      setTestOk(false);
      setTestMsg(err instanceof Error ? err.message : "로컬 서비스에 연결할 수 없습니다");
    } finally {
      setTesting(false);
    }
  };

  const handleTestGateway = async () => {
    if (gwTesting) return;
    const raw = gatewayUrl.trim();
    if (!raw) {
      setGwTestOk(false);
      setGwTestMsg("먼저 게이트웨이 주소를 입력하세요 (예: 127.0.0.1:8780)");
      return;
    }
    setGwTesting(true);
    setGwTestOk(null);
    setGwTestMsg("게이트웨이 연결과 핸드셰이크를 확인하는 중...");
    try {
      const res = await fetch(`${daemonHttp}/api/gateway/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gateway_url: raw,
          gateway_token: gatewayToken.trim() || undefined,
        }),
      });
      const data = (await res.json()) as GatewayTestResult;
      setGwTestOk(Boolean(data.ok));
      if (data.gateway_url) {
        setGatewayUrl(data.gateway_url);
      }
      if (data.ok) {
        const modes = (data.modes || []).join(" / ") || "step";
        setGwTestMsg(`게이트웨이 연결 성공 · ${data.latency_ms} ms · 모드: ${modes}`);
      } else {
        setGwTestMsg(data.error || "게이트웨이 연결 실패. 게이트웨이가 실행 중인지 확인하세요");
      }
    } catch (err) {
      setGwTestOk(false);
      setGwTestMsg(err instanceof Error ? err.message : "로컬 클라이언트 서비스에 연결할 수 없습니다");
    } finally {
      setGwTesting(false);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    if (useGateway && !gatewayUrl.trim()) {
      setSaveErr(true);
      setSaveMsg("게이트웨이 주소를 입력하세요 (예: 127.0.0.1:8780)");
      return;
    }
    setSaving(true);
    setSaveErr(false);
    setSaveMsg("저장 중...");
    try {
      const patch: Record<string, unknown> = {
        stt_base_url: sttBaseUrl.trim(),
        stt_model: sttModel.trim() || "whisper-1",
        voice_lang: voiceLang.trim(),
        voice_auto_send: voiceAutoSend,
        voice_tts: voiceTts,
        policy,
        takeover_guard: takeoverGuard,
        focus_guard: focusGuard,
        focus_guard_windows: focusGuardWindows.trim(),
        auto_overlay: autoOverlay,
        record_trajectory: recordTrajectory,
        local_fast_commands: localFastCommands,
        gateway_url: useGateway ? gatewayUrl.trim() : "",
        gateway_profile: gatewayProfile || "auto",
      };
      if (connMode === "claude" || connMode === "chatgpt") {
        patch.provider = SUBSCRIPTIONS[connMode].provider;
        patch.model = subModel[connMode];
        patch.realtime = false;
      } else if (!useGateway) {
        patch.provider = "openai";
        patch.base_url = baseUrl.trim();
        patch.model = model.trim();
        patch.openai_tool_calling = true;
        patch.realtime = false;
        if (apiKey.trim()) patch.api_key = apiKey.trim();
      } else if (gatewayToken.trim()) {
        patch.gateway_token = gatewayToken.trim();
      }
      if (sttApiKey.trim()) patch.stt_api_key = sttApiKey.trim();

      const res = await fetch(`${daemonHttp}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || "저장 실패");
      }
      const next = (await res.json()) as ClientSettings;
      hydrate(next);
      setApiKey("");
      setSttApiKey("");
      setGatewayToken("");
      setSaveMsg(useGateway ? "게이트웨이 설정을 저장했고 바로 적용됩니다" : "설정을 저장했고 바로 적용됩니다");
      window.setTimeout(() => setSaveMsg(""), 2600);
    } catch (err) {
      setSaveErr(true);
      setSaveMsg(err instanceof Error ? err.message : "저장 실패");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-shell">
      {/* Custom draggable titlebar */}
      <header className="st-titlebar">
        <div className="st-brand">
          <span className="st-orb-dot" />
          <span>KO-OpenSkydive 설정</span>
        </div>
        <div className="st-win-actions">
          <button
            type="button"
            className="st-win-btn"
            onClick={() => window.skydiveShell?.minimizeSettings()}
            title="최소화"
          >
            —
          </button>
          <button
            type="button"
            className="st-win-btn close"
            onClick={() => window.skydiveShell?.closeSettings()}
            title="설정 창 닫기"
          >
            ✕
          </button>
        </div>
      </header>

      <div className="st-layout">
        <nav className="st-nav">
          <button
            type="button"
            className={`st-nav-item ${tab === "llm" ? "active" : ""}`}
            onClick={() => setTab("llm")}
          >
            모델 연결
          </button>
          <button
            type="button"
            className={`st-nav-item ${tab === "voice" ? "active" : ""}`}
            onClick={() => setTab("voice")}
          >
            음성 입력과 읽어주기
          </button>
          <button
            type="button"
            className={`st-nav-item ${tab === "safety" ? "active" : ""}`}
            onClick={() => setTab("safety")}
          >
            보안 및 고급
          </button>
          <div className="st-nav-spacer" />
          <button
            type="button"
            className="st-nav-link"
            onClick={() => window.skydiveShell?.openInspector()}
          >
            Web 디버그 콘솔 ↗
          </button>
        </nav>

        <main className="st-content">
          {loading ? (
            <div className="st-loading">설정을 불러오는 중...</div>
          ) : (
            <>
              {tab === "llm" && (
                <section className="st-section">
                  <h2>모델 연결</h2>
                  <p className="st-desc">
                    화면을 보고 조작할 AI 모델을 고르세요. 이미 쓰는 <strong>Claude·ChatGPT 구독</strong>으로 바로 연결하거나, API 키·게이트웨이로 연결할 수 있습니다.
                  </p>
                  <div className="st-modes" role="radiogroup" aria-label="모델 연결 방식">
                    {(
                      [
                        { key: "claude", title: "Claude 구독", sub: "Pro · Max 로그인", status: auth?.["claude-code"] },
                        { key: "chatgpt", title: "ChatGPT 구독", sub: "Plus · Pro 로그인", status: auth?.codex },
                        { key: "api", title: "API 키", sub: "OpenAI 호환 · 로컬", status: undefined },
                        { key: "gateway", title: "추론 게이트웨이", sub: "SGLang · vLLM", status: undefined },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        role="radio"
                        aria-checked={connMode === m.key}
                        className={`st-mode ${connMode === m.key ? "active" : ""}`}
                        onClick={() => {
                          setConnMode(m.key);
                          setLoginMsg("");
                          if (m.key === "gateway" && !gatewayUrl.trim()) setGatewayUrl("ws://127.0.0.1:8780/gateway/v1/ws");
                        }}
                      >
                        <span className="st-mode-title">
                          {m.title}
                          {m.status && (
                            <span className={`st-dot ${m.status.logged_in ? "ok" : "off"}`} aria-label={m.status.logged_in ? "연결됨" : "로그인 필요"} />
                          )}
                        </span>
                        <span className="st-mode-sub">{m.sub}</span>
                      </button>
                    ))}
                  </div>

                  {(connMode === "claude" || connMode === "chatgpt") && (() => {
                    const sub = SUBSCRIPTIONS[connMode];
                    const st = auth?.[sub.provider];
                    return (
                      <>
                        <div className="st-sub-card">
                          <div className="st-sub-head">
                            <div>
                              <strong>{sub.plan}</strong>
                              <span className="st-sub-via">{sub.cli} 로그인으로 연결 · API 키 불필요</span>
                            </div>
                            <span className={`st-badge ${st?.logged_in ? "ok" : ""}`}>
                              {authBusy && !st ? "확인 중..." : st?.logged_in ? "연결됨" : st?.installed === false ? "CLI 미설치" : "로그인 필요"}
                            </span>
                          </div>
                          {st && <p className="st-sub-detail">{st.detail}</p>}
                          <div className="st-test-row">
                            {st?.installed !== false && (
                              <button
                                type="button"
                                className={`st-btn ${st?.logged_in ? "secondary" : "primary"}`}
                                onClick={() => handleLogin(sub.provider)}
                              >
                                {st?.logged_in ? "다른 계정으로 로그인" : `${sub.title} 로그인`}
                              </button>
                            )}
                            <button type="button" className="st-btn ghost" onClick={() => loadAuth()} disabled={authBusy}>
                              {authBusy ? "확인 중..." : "상태 새로고침"}
                            </button>
                            {loginMsg && <span className="st-hint">{loginMsg}</span>}
                          </div>
                        </div>

                        <div className="st-field">
                          <label>모델</label>
                          {connMode === "claude" ? (
                            <select
                              value={subModel.claude}
                              onChange={(e) => setSubModel((prev) => ({ ...prev, claude: e.target.value }))}
                            >
                              {sub.models.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              value={subModel.chatgpt}
                              onChange={(e) => setSubModel((prev) => ({ ...prev, chatgpt: e.target.value }))}
                              placeholder="비워 두면 Codex 기본 모델 사용"
                            />
                          )}
                        </div>
                        <p className="st-desc">{sub.note}</p>
                      </>
                    );
                  })()}

                  {connMode === "gateway" && (
                    <>
                      <p className="st-desc">
                        추론 게이트웨이(SGLang / vLLM / 클라우드 라우팅 게이트웨이 등)를 실행한 뒤 <strong>게이트웨이 주소만 입력하고 저장</strong>하면 됩니다. 클라이언트에는 모델 API Key가 필요 없습니다. <code>127.0.0.1:8780</code> 또는 <code>http://127.0.0.1:8780</code> 같은 짧은 형식도 되며, <code>/gateway/v1/ws</code>가 자동으로 붙습니다.
                      </p>

                      <div className="st-presets">
                        <button
                          type="button"
                          className="st-chip"
                          onClick={() => setGatewayUrl("ws://127.0.0.1:8780/gateway/v1/ws")}
                        >
                          이 PC 기본값 (127.0.0.1:8780)
                        </button>
                      </div>

                      <div className="st-field">
                        <label>게이트웨이 주소 (Gateway URL)</label>
                        <input
                          value={gatewayUrl}
                          onChange={(e) => setGatewayUrl(e.target.value)}
                          placeholder="127.0.0.1:8780 또는 ws://127.0.0.1:8780/gateway/v1/ws"
                        />
                      </div>

                      <div className="st-grid-2">
                        <div className="st-field">
                          <label>
                            Gateway Token (선택){" "}
                            {settings?.has_gateway_token && <span className="st-badge">저장됨</span>}
                          </label>
                          <input
                            type="password"
                            value={gatewayToken}
                            onChange={(e) => setGatewayToken(e.target.value)}
                            placeholder={settings?.has_gateway_token ? "•••••••• (비워 두면 기존 값 유지)" : "게이트웨이에 인증이 없으면 비워 두세요"}
                          />
                        </div>
                        <div className="st-field">
                          <label>라우팅 모드 (Profile)</label>
                          <select value={gatewayProfile} onChange={(e) => setGatewayProfile(e.target.value)}>
                            <option value="auto">auto — 최적 경로 자동 선택</option>
                            <option value="realtime">realtime — 전이중 실시간 우선</option>
                            <option value="local-realtime">local-realtime — 로컬 저지연 우선</option>
                            <option value="low-latency">low-latency — 최고 속도 우선</option>
                            <option value="step">step — 일반 단계별 모드</option>
                          </select>
                        </div>
                      </div>

                      <div className="st-test-row">
                        <button
                          type="button"
                          className="st-btn secondary"
                          onClick={handleTestGateway}
                          disabled={gwTesting}
                        >
                          {gwTesting ? "확인 중..." : "게이트웨이 연결 테스트"}
                        </button>
                        {gwTestMsg && (
                          <span className={`st-hint ${gwTestOk === true ? "ok" : gwTestOk === false ? "err" : ""}`}>
                            {gwTestMsg}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                  {connMode === "api" && (
                    <>
                      <p className="st-desc">
                        <strong>이미지 인식(Vision)을 지원하는</strong> OpenAI-Compatible API 주소와 Key(GPT-4.1, Claude, Gemini, Qwen-VL 중계 또는 로컬 Ollama 등)를 입력하면 데스크톱을 조작할 수 있습니다.
                      </p>

                      <div className="st-presets">
                        {LLM_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            className="st-chip"
                            onClick={() => {
                              setBaseUrl(p.base_url);
                              setModel(p.model);
                            }}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>

                      <div className="st-field">
                        <label>API Base URL</label>
                        <input
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder="https://api.openai.com/v1"
                        />
                      </div>

                      <div className="st-field">
                        <label>
                          API Key{" "}
                          <span className="st-badge">
                            {settings?.has_api_key ? "저장됨" : "미설정 (로컬 모델은 비워 둬도 됨)"}
                          </span>
                        </label>
                        <input
                          type="password"
                          value={apiKey}
                          onChange={(e) => setApiKey(e.target.value)}
                          placeholder={settings?.has_api_key ? "•••••••• (비워 두면 기존 값 유지)" : "sk-..."}
                        />
                      </div>

                      <div className="st-field">
                        <label>비전 모델 Model ID</label>
                        <input
                          list="st-model-list"
                          value={model}
                          onChange={(e) => setModel(e.target.value)}
                          placeholder="gpt-4.1 / claude-sonnet-4 / gemini-2.5-flash"
                        />
                        <datalist id="st-model-list">
                          {availableModels.map((m) => (
                            <option key={m} value={m} />
                          ))}
                        </datalist>
                      </div>

                      <div className="st-test-row">
                        <button
                          type="button"
                          className="st-btn secondary"
                          onClick={handleTest}
                          disabled={testing}
                        >
                          {testing ? "테스트 중..." : "연결 테스트 및 모델 가져오기"}
                        </button>
                        {testMsg && (
                          <span className={`st-hint ${testOk === true ? "ok" : testOk === false ? "err" : ""}`}>
                            {testMsg}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </section>
              )}

              {tab === "voice" && (
                <section className="st-section">
                  <h2>음성 입력 (OpenAI Whisper 호환)</h2>
                  <p className="st-desc">
                    기본적으로 "LLM API"의 Base URL과 API Key를 그대로 사용해 <code>/audio/transcriptions</code>를 호출합니다.
                    주 모델 API가 음성 인식을 지원하지 않으면 아래에 Groq / OpenAI / SiliconFlow / 로컬 Whisper 주소를 따로 입력하세요.
                  </p>

                  <div className="st-presets">
                    {STT_MODEL_PRESETS.map((p) => (
                      <button
                        key={p.model}
                        type="button"
                        className="st-chip"
                        onClick={() => setSttModel(p.model)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="st-grid-2">
                    <div className="st-field">
                      <label>음성 인식 모델 (STT Model)</label>
                      <input
                        value={sttModel}
                        onChange={(e) => setSttModel(e.target.value)}
                        placeholder="whisper-1"
                      />
                    </div>
                    <div className="st-field">
                      <label>인식 언어</label>
                      <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value)}>
                        <option value="">자동 감지</option>
                        <option value="zh">중국어 (zh)</option>
                        <option value="en">English (en)</option>
                        <option value="ja">일본어 (ja)</option>
                      </select>
                    </div>
                  </div>

                  <div className="st-field">
                    <label>별도 STT Base URL (선택, 비우면 LLM API 주소 사용)</label>
                    <input
                      value={sttBaseUrl}
                      onChange={(e) => setSttBaseUrl(e.target.value)}
                      placeholder={settings?.effective_base_url || "https://api.openai.com/v1"}
                    />
                  </div>

                  <div className="st-field">
                    <label>
                      별도 STT API Key (선택){" "}
                      {settings?.has_stt_api_key && <span className="st-badge">별도 저장됨</span>}
                    </label>
                    <input
                      type="password"
                      value={sttApiKey}
                      onChange={(e) => setSttApiKey(e.target.value)}
                      placeholder={
                        settings?.has_stt_api_key
                          ? "•••••••• (비워 두면 기존 값 유지)"
                          : "비우면 위의 LLM API Key 사용"
                      }
                    />
                  </div>

                  <div className="st-toggles">
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={voiceAutoSend}
                        onChange={(e) => setVoiceAutoSend(e.target.checked)}
                      />
                      <span>음성 인식 후 자동으로 보내서 실행 (체크 해제 시 입력창에만 채움)</span>
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={voiceTts}
                        onChange={(e) => setVoiceTts(e.target.checked)}
                      />
                      <span>작업 완료나 질문 시 답변 읽어주기 (TTS)</span>
                    </label>
                  </div>

                  <div className="st-shortcut-card">
                    <div>
                      <kbd>Ctrl+Shift+V</kbd> 음성 입력 시작 / 중지 (말을 멈추고 1.5초 뒤 자동 받아쓰기)
                    </div>
                    <div>
                      <kbd>Ctrl+Shift+Space</kbd> 플로팅 버튼 텍스트 입력창 열기 / 접기
                    </div>
                    <div>
                      <kbd>Ctrl+Shift+X</kbd> 또는 <kbd>Esc</kbd> 두 번으로 작업 긴급 중지
                    </div>
                  </div>
                </section>
              )}

              {tab === "safety" && (
                <section className="st-section">
                  <h2>보안 및 고급 옵션</h2>

                  <div className="st-field">
                    <label>위험 작업 차단 정책</label>
                    <select
                      value={policy}
                      onChange={(e) => setPolicy(e.target.value as ClientSettings["policy"])}
                    >
                      <option value="strict">strict — 민감한 작업은 엄격하게 확인</option>
                      <option value="balanced">balanced — 균형 모드 (권장)</option>
                      <option value="permissive">permissive — 느슨한 모드</option>
                      <option value="guide">guide — 읽기 전용 안내 모드 (표시만 하고 조작하지 않음)</option>
                    </select>
                  </div>

                  <div className="st-toggles">
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={takeoverGuard}
                        onChange={(e) => setTakeoverGuard(e.target.checked)}
                      />
                      <span>실제 마우스 조작 시 즉시 양보 (마우스를 건드리면 바로 일시정지, 자동으로 되찾지 않음)</span>
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={focusGuard}
                        onChange={(e) => setFocusGuard(e.target.checked)}
                      />
                      <span>전면 포커스 보호 (KO-OpenSkydive 자체 창에 텍스트가 잘못 입력되는 것을 방지)</span>
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={autoOverlay}
                        onChange={(e) => setAutoOverlay(e.target.checked)}
                      />
                      <span>화면 투명 오버레이 강조 표시 (클릭·드래그 위치를 자동 표시)</span>
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={localFastCommands}
                        onChange={(e) => setLocalFastCommands(e.target.checked)}
                      />
                      <span>L0 무캡처 로컬 빠른 명령 (스크롤/단축키/표시 등 자주 쓰는 명령을 밀리초 단위로 바로 실행)</span>
                    </label>
                    <label className="st-toggle">
                      <input
                        type="checkbox"
                        checked={recordTrajectory}
                        onChange={(e) => setRecordTrajectory(e.target.checked)}
                      />
                      <span>norm1000 궤적 데이터 로컬 녹화 (모델 학습용)</span>
                    </label>
                  </div>

                  <div className="st-field">
                    <label>추가 포커스 보호 창 키워드 (쉼표로 구분, 선택)</label>
                    <input
                      value={focusGuardWindows}
                      onChange={(e) => setFocusGuardWindows(e.target.value)}
                      placeholder="예: 1Password, Keepass (비우면 OpenSkydive만 보호)"
                    />
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      <footer className="st-footer">
        <span className={`st-save-msg ${saveErr ? "err" : ""}`}>{saveMsg}</span>
        <div className="st-footer-btns">
          <button
            type="button"
            className="st-btn ghost"
            onClick={() => window.skydiveShell?.closeSettings()}
          >
            닫기
          </button>
          <button
            type="button"
            className="st-btn primary"
            onClick={handleSave}
            disabled={saving || loading}
          >
            {saving ? "저장 중..." : "저장 및 적용"}
          </button>
        </div>
      </footer>
    </div>
  );
}
