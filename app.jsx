import React, {
  useState,
  useEffect,
  useMemo,
  createContext,
  useContext,
  useRef,
} from 'react';
import { motion, AnimatePresence } from 'framer-motion';

// --- FIREBASE IMPORTS (MANDATORY) ---
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  addDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  limit,
} from 'firebase/firestore';

// --- CONFIG & CONSTANTS ---
const EMOTION_MAP = {
  sad: {
    gradient: 'bg-gradient-to-br from-gray-900 via-indigo-950 to-amber-900',
    sound: 'piano.mp3',
    text: 'text-amber-200',
    accent: 'text-amber-400',
    glow: 'shadow-amber-500/50',
    hex: '#fbbf24',
  },
  energetic: {
    gradient: 'bg-gradient-to-br from-blue-900 via-gray-900 to-gray-950',
    sound: 'beat.mp3',
    text: 'text-white',
    accent: 'text-blue-400',
    glow: 'shadow-blue-500/50',
    hex: '#60a5fa',
  },
  anxious: {
    gradient: 'bg-gradient-to-br from-red-950 via-gray-900 to-blue-900',
    sound: 'nature.mp3',
    text: 'text-blue-100',
    accent: 'text-red-400',
    glow: 'shadow-red-500/50',
    hex: '#f87171',
  },
  calm: {
    gradient: 'bg-gradient-to-br from-purple-950 via-blue-900 to-purple-800',
    sound: 'hum.mp3',
    text: 'text-purple-200',
    accent: 'text-green-400',
    glow: 'shadow-green-500/50',
    hex: '#4ade80',
  },
};

const INITIAL_EMOTION = 'calm';
const AI_MODEL = 'llama-3.3-70b-versatile';

// --- HELPER: Safe Text Renderer ---
const safeRender = (content) => {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string' || typeof content === 'number')
    return content;
  if (Array.isArray(content)) return content.map(safeRender).join(', ');
  if (typeof content === 'object') return JSON.stringify(content);
  return String(content);
};

// --- MOCK STORAGE HELPERS ---
const mockLocalStorage = {
  save: (key, data) => {
    try {
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const newItem = {
        id: Date.now().toString(),
        ...data,
        timestamp: { toDate: () => new Date(), toMillis: () => Date.now() },
      };
      const updated = [newItem, ...existing];
      localStorage.setItem(key, JSON.stringify(updated));
      window.dispatchEvent(new Event('local_storage_update'));
      return newItem;
    } catch (e) {
      console.error('Local save failed', e);
      return null;
    }
  },
  get: (key, limitCount = 100) => {
    try {
      const data = JSON.parse(localStorage.getItem(key) || '[]');
      return data.slice(0, limitCount).map((item) => ({
        ...item,
        timestamp: {
          toDate: () =>
            new Date(
              item.timestamp?.seconds
                ? item.timestamp.seconds * 1000
                : item.timestamp?.toMillis
                ? item.timestamp.toMillis()
                : Date.now()
            ),
          toMillis: () =>
            item.timestamp?.seconds
              ? item.timestamp.seconds * 1000
              : item.timestamp?.toMillis
              ? item.timestamp.toMillis()
              : Date.now(),
        },
      }));
    } catch (e) {
      return [];
    }
  },
};

// Firestore Path Helper
const getJournalCollectionRef = (db, appId, userId) => {
  const safeAppId = (appId || 'default-app-id')
    .replace(/\//g, '_')
    .replace(/\./g, '-');
  return collection(db, `artifacts/${safeAppId}/users/${userId}/journals`);
};

// --- STAGE 1: Global Context ---

const AppContext = createContext();
const useAppContext = () => useContext(AppContext);

const AppProvider = ({ children }) => {
  const [emotion, setEmotion] = useState(INITIAL_EMOTION);
  const theme = EMOTION_MAP[emotion] || EMOTION_MAP.calm;
  const [db, setDb] = useState(null);
  const [auth, setAuth] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [message, setMessage] = useState(null);
  const [appId, setAppId] = useState('default-app-id');
  const [userApiKey, setUserApiKey] = useState(
    () => localStorage.getItem('user_groq_key') || ''
  );
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    if (userApiKey) localStorage.setItem('user_groq_key', userApiKey);
  }, [userApiKey]);

  useEffect(() => {
    try {
      const rawAppId =
        typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
      setAppId(rawAppId.replace(/\//g, '_').replace(/\./g, '-'));

      const firebaseConfig = {};
      if (typeof __firebase_config !== 'undefined') {
        try {
          Object.assign(firebaseConfig, JSON.parse(__firebase_config));
        } catch (e) {
          console.warn('Config parse error', e);
        }
      }

      if (!firebaseConfig.apiKey) {
        console.warn('No Firebase Config found. Offline Mode.');
        setIsDemoMode(true);
        setDb('local');
        setUserId('guest-user');
        setIsAuthReady(true);
        if (!sessionStorage.getItem('offline_msg_shown')) {
          setMessage({ type: 'info', text: 'Running in Offline Mode' });
          sessionStorage.setItem('offline_msg_shown', 'true');
        }
        return;
      }

      const app = initializeApp(firebaseConfig);
      setDb(getFirestore(app));
      const authInstance = getAuth(app);
      setAuth(authInstance);

      const unsubscribe = onAuthStateChanged(authInstance, async (user) => {
        if (user) {
          setUserId(user.uid);
          setIsAuthReady(true);
        } else {
          try {
            if (
              typeof __initial_auth_token !== 'undefined' &&
              __initial_auth_token
            ) {
              await signInWithCustomToken(authInstance, __initial_auth_token);
            } else {
              await signInAnonymously(authInstance);
            }
          } catch (error) {
            await signInAnonymously(authInstance);
          }
        }
      });
      return () => unsubscribe();
    } catch (e) {
      console.error('Firebase init failed:', e);
      setIsDemoMode(true);
      setDb('local');
      setUserId('guest-user');
      setIsAuthReady(true);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    if (isDemoMode) {
      const updateEmotion = () => {
        const journals = mockLocalStorage.get('ai_mirror_journals', 1);
        if (journals.length > 0) {
          const latest = journals[0].analysis?.emotion || INITIAL_EMOTION;
          if (EMOTION_MAP[latest]) setEmotion(latest);
        }
      };
      updateEmotion();
      window.addEventListener('local_storage_update', updateEmotion);
      return () =>
        window.removeEventListener('local_storage_update', updateEmotion);
    }
    if (db && db !== 'local' && appId) {
      const q = query(
        getJournalCollectionRef(db, appId, userId),
        orderBy('timestamp', 'desc'),
        limit(1)
      );
      const unsub = onSnapshot(q, (snap) => {
        if (!snap.empty) {
          const latest =
            snap.docs[0].data().analysis?.emotion || INITIAL_EMOTION;
          if (EMOTION_MAP[latest]) setEmotion(latest);
        }
      });
      return () => unsub();
    }
  }, [db, userId, isDemoMode, appId]);

  const showMessage = (text, type = 'info') => {
    setMessage({ text, type });
    setTimeout(() => setMessage(null), 5000);
  };

  return (
    <AppContext.Provider
      value={{
        emotion,
        setEmotion,
        theme,
        db,
        auth,
        userId,
        isAuthReady,
        isDemoMode,
        showMessage,
        appId,
        userApiKey,
        setUserApiKey,
        showSettings,
        setShowSettings,
      }}
    >
      <ThemeManager>{children}</ThemeManager>
      <MessagePopup message={message} setMessage={setMessage} />
      <SettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
      />
    </AppContext.Provider>
  );
};

// --- COMPONENTS ---
const SettingsModal = ({ isOpen, onClose }) => {
  const { userApiKey, setUserApiKey, theme } = useAppContext();
  const [keyInput, setKeyInput] = useState(userApiKey);
  useEffect(() => {
    setKeyInput(userApiKey);
  }, [userApiKey]);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-md p-6 shadow-2xl"
      >
        <h2 className="text-xl font-bold text-white mb-4">Settings</h2>
        <div className="mb-6">
          <label className="block text-sm font-medium text-white/70 mb-2">
            Groq API Key
          </label>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Paste gsk_... key here"
            className="w-full p-3 bg-white/5 border border-white/10 rounded-lg outline-none focus:border-white/30 text-white"
          />
          <p className="text-xs text-white/40 mt-2">
            Get free key at console.groq.com
          </p>
        </div>
        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              setUserApiKey(keyInput);
              onClose();
            }}
            className={`px-4 py-2 rounded-lg font-bold text-black ${theme.accent.replace(
              'text-',
              'bg-'
            )}`}
          >
            Save
          </button>
        </div>
      </motion.div>
    </div>
  );
};

const MessagePopup = ({ message, setMessage }) => {
  if (!message) return null;
  const colorMap = {
    info: 'bg-blue-600',
    error: 'bg-red-600',
    success: 'bg-green-600',
  };
  return (
    <motion.div
      initial={{ y: 50, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 50, opacity: 0 }}
      className={`fixed bottom-4 left-1/2 -translate-x-1/2 p-4 rounded-lg shadow-2xl text-white z-[60] font-semibold ${
        colorMap[message.type]
      }`}
    >
      {message.text}
      <button
        onClick={() => setMessage(null)}
        className="ml-4 font-bold opacity-70"
      >
        &times;
      </button>
    </motion.div>
  );
};

const ThemeManager = ({ children }) => {
  const { theme } = useAppContext();
  return (
    <motion.div
      key={theme.gradient}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.5 }}
      className={`min-h-screen font-sans transition-all duration-1000 ${theme.gradient} ${theme.text}`}
    >
      {children}
    </motion.div>
  );
};

const AudioController = () => {
  const { emotion, theme } = useAppContext();
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef(null);
  const audioUrls = useMemo(
    () => ({
      piano:
        'https://cdn.pixabay.com/download/audio/2022/03/24/audio_c8c8a73467.mp3',
      beat: 'https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3',
      nature:
        'https://cdn.pixabay.com/download/audio/2022/04/27/audio_67bcf729cf.mp3',
      hum: 'https://cdn.pixabay.com/download/audio/2022/03/09/audio_c8c8a73467.mp3',
    }),
    []
  );

  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.loop = true;
    }
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const trackUrl = audioUrls[theme.sound.split('.')[0]] || audioUrls.hum;
    if (audio.src !== trackUrl) {
      audio.src = trackUrl;
      audio.volume = 0.4;
    }

    if (isPlaying) {
      audio.play().catch((e) => {
        console.warn('Audio blocked', e);
        setIsPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [theme, isPlaying, audioUrls]);

  return (
    <div className="p-4 bg-black/40 backdrop-blur-md rounded-full shadow-2xl fixed bottom-6 right-6 z-50 border border-white/10">
      <button
        onClick={() => setIsPlaying(!isPlaying)}
        className={`p-3 rounded-full bg-white/10 hover:bg-white/20 ${
          isPlaying ? 'text-white' : 'text-white/50'
        }`}
      >
        {isPlaying ? (
          <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24">
            <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
          </svg>
        ) : (
          <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24">
            <path d="M8 5v14l11-7z" />
          </svg>
        )}
      </button>
    </div>
  );
};

const Sidebar = ({ setRoute, currentRoute }) => {
  const { theme, userId, isAuthReady, setShowSettings } = useAppContext();
  const navItems = [
    { id: 'mirror', name: 'Mirror', icon: '🪞' },
    { id: 'navigator', name: 'Navigator', icon: '🌍' },
    { id: 'weaver', name: 'Weaver', icon: '🧵' },
    { id: 'decoder', name: 'Decoder', icon: '🌙' },
  ];

  return (
    <motion.div
      className={`fixed left-0 top-0 h-full w-20 xl:w-64 p-4 z-40 bg-black/40 backdrop-blur-sm border-r border-white/10 flex flex-col items-center xl:items-start`}
      initial={{ x: -100 }}
      animate={{ x: 0 }}
    >
      <div className={`text-2xl font-bold mb-8 ${theme.accent}`}>AI MIRROR</div>
      <nav className="space-y-4 w-full">
        {navItems.map((item) => (
          <motion.button
            key={item.id}
            onClick={() => setRoute(item.id)}
            className={`w-full flex items-center p-3 rounded-xl transition-all ${
              currentRoute === item.id
                ? `bg-white/10 ring-2 ${theme.glow}`
                : 'hover:bg-white/5'
            }`}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.98 }}
          >
            <span className="text-2xl mr-4">{item.icon}</span>
            <span className="hidden xl:block font-semibold">{item.name}</span>
          </motion.button>
        ))}
      </nav>
      <div className="mt-auto pt-4 border-t border-white/10 w-full text-center xl:text-left">
        <button
          onClick={() => setShowSettings(true)}
          className="w-full flex items-center p-2 rounded-lg hover:bg-white/10 mb-4 text-xs font-semibold text-white/70"
        >
          <span className="text-lg mr-3">⚙️</span> Settings
        </button>
        <p className="text-xs font-semibold opacity-50 mb-1">
          ID:{' '}
          {isAuthReady
            ? userId
              ? userId.substring(0, 6) + '...'
              : 'Anon'
            : '...'}
        </p>
      </div>
    </motion.div>
  );
};

// --- API CALLER ---
const callAI = async (userPrompt, systemInstruction, responseSchema) => {
  const apiKey =
    localStorage.getItem('user_groq_key') ||
    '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';
  const apiUrl = 'https://api.groq.com/openai/v1/chat/completions';

  if (!apiKey) throw new Error('Missing API Key.');

  const payload = {
    model: AI_MODEL,
    messages: [
      {
        role: 'system',
        content: systemInstruction + ' Respond strictly in JSON format.',
      },
      { role: 'user', content: userPrompt },
    ],
    response_format: { type: 'json_object' },
  };

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const txt = await response.text();
      throw new Error(`API Error: ${txt}`);
    }
    const result = await response.json();
    return JSON.parse(result.choices[0].message.content);
  } catch (error) {
    throw error;
  }
};

// --- MIRROR MODULE ---
const InteractiveHistoryGraph = ({ entries, onSelectEntry }) => {
  const { theme } = useAppContext();
  const width = 800,
    height = 300,
    padding = 50;
  const [hovered, setHovered] = useState(null);
  const validEntries = useMemo(
    () =>
      entries
        .filter((e) => e.timestamp && e.analysis)
        .sort((a, b) => a.timestamp.toMillis() - b.timestamp.toMillis()),
    [entries]
  );

  if (validEntries.length < 1)
    return (
      <div className="w-full h-48 flex items-center justify-center bg-white/5 rounded-3xl border border-white/5 text-white/30 uppercase tracking-widest">
        Awaiting Data...
      </div>
    );

  const minTime = validEntries[0].timestamp.toMillis();
  const timeRange =
    validEntries[validEntries.length - 1].timestamp.toMillis() - minTime || 1;
  const points = validEntries.map((e) => ({
    x:
      padding +
      ((e.timestamp.toMillis() - minTime) / timeRange) * (width - padding * 2),
    y:
      height -
      padding -
      ((e.analysis?.currentIntensity || 50) / 100) * (height - padding * 2),
    e,
  }));

  return (
    <div className="w-full overflow-x-auto pb-6">
      <div className="min-w-[800px] p-8 bg-gradient-to-b from-white/5 to-transparent rounded-3xl border border-white/10 shadow-2xl relative">
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="overflow-visible"
        >
          <path
            d={`M ${points.map((p) => `${p.x} ${p.y}`).join(' L ')}`}
            fill="none"
            stroke="white"
            strokeWidth="1"
            strokeOpacity="0.3"
          />
          {points.map((p, i) => (
            <motion.g
              key={p.e.id}
              onMouseEnter={() => setHovered(p.e.id)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectEntry(p.e)}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: i * 0.1 }}
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={hovered === p.e.id ? 8 : 5}
                fill={EMOTION_MAP[p.e.analysis?.emotion]?.hex || '#fff'}
                stroke="white"
                strokeWidth={2}
                className="cursor-pointer"
              />
              {hovered === p.e.id && (
                <foreignObject
                  x={p.x - 75}
                  y={p.y - 90}
                  width="150"
                  height="80"
                >
                  <div className="bg-black/90 backdrop-blur p-3 rounded-xl border border-white/20 text-center text-white">
                    <p className="text-[10px] uppercase tracking-wider opacity-60">
                      {new Date(p.e.timestamp.toDate()).toLocaleDateString()}
                    </p>
                    <p className="text-sm font-bold capitalize">
                      {safeRender(p.e.analysis?.emotion)}
                    </p>
                  </div>
                </foreignObject>
              )}
            </motion.g>
          ))}
        </svg>
      </div>
    </div>
  );
};

const MirrorModule = () => {
  const { db, userId, isDemoMode, showMessage, appId, setShowSettings } =
    useAppContext();
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [reflections, setReflections] = useState([]);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    if (!userId) return;
    if (isDemoMode) {
      const load = () =>
        setReflections(mockLocalStorage.get('ai_mirror_journals'));
      load();
      window.addEventListener('local_storage_update', load);
      return () => window.removeEventListener('local_storage_update', load);
    }
    if (db && db !== 'local' && appId) {
      const q = query(
        getJournalCollectionRef(db, appId, userId),
        orderBy('timestamp', 'desc')
      );
      const unsub = onSnapshot(q, (snap) =>
        setReflections(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      );
      return () => unsub();
    }
  }, [db, userId, isDemoMode, appId]);

  const analyze = async () => {
    if (text.length < 10) return showMessage('Write more.', 'info');
    setLoading(true);
    try {
      const sys = `You are 'AI Mirror', a wise sage. Analyze deeply. JSON: emotion, currentIntensity(0-100), psychologicalState(poetic), summary(100 words, profound, metaphorical), roadmap(3 practical steps), professionalAdvice(wisdom).`;
      const res = await callAI(text, sys, {
        type: 'OBJECT',
        properties: {
          emotion: { type: 'STRING' },
          currentIntensity: { type: 'NUMBER' },
          psychologicalState: { type: 'STRING' },
          summary: { type: 'STRING' },
          roadmap: { type: 'ARRAY', items: { type: 'STRING' } },
          professionalAdvice: { type: 'STRING' },
        },
      });
      const entry = { text, analysis: res };

      if (isDemoMode) {
        const s = mockLocalStorage.save('ai_mirror_journals', entry);
        setSelected(s);
      } else {
        const ref = await addDoc(getJournalCollectionRef(db, appId, userId), {
          ...entry,
          timestamp: serverTimestamp(),
        });
        setSelected({
          id: ref.id,
          ...entry,
          timestamp: { toMillis: () => Date.now(), toDate: () => new Date() },
        });
      }
      setText('');
      showMessage('Reflected.', 'success');
    } catch (e) {
      showMessage(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-8">
      <div className="p-6 bg-black/30 rounded-xl shadow-2xl mb-8 border border-white/5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows="4"
          placeholder="What weighs on your heart?"
          className="w-full p-4 bg-white/5 border border-white/10 rounded-lg outline-none"
          disabled={loading}
        />
        <div className="flex justify-end mt-4">
          <button
            onClick={analyze}
            className="px-6 py-2 rounded-lg bg-white/10 hover:bg-white/20 font-bold"
            disabled={loading}
          >
            {loading ? '...' : 'Reflect'}
          </button>
        </div>
      </div>
      <InteractiveHistoryGraph
        entries={reflections}
        onSelectEntry={setSelected}
      />
      <AnimatePresence>
        {selected && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setSelected(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 shadow-2xl"
            >
              <h2 className="text-3xl font-bold mb-2 capitalize text-white">
                {safeRender(selected.analysis.emotion)}{' '}
                <span className="text-sm font-normal opacity-50">
                  {selected.analysis.currentIntensity}%
                </span>
              </h2>
              <p className="text-white/70 mb-6 italic">
                {safeRender(selected.analysis.psychologicalState)}
              </p>
              <div className="space-y-6">
                <div className="p-4 bg-white/5 rounded-xl border-l-4 border-white/20">
                  <p className="text-gray-300 leading-relaxed">
                    {safeRender(selected.analysis.summary)}
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-black/20 rounded-xl">
                    <h3 className="text-xs font-bold uppercase opacity-50 mb-2">
                      Path Forward
                    </h3>
                    <ul className="space-y-2">
                      {selected.analysis.roadmap?.map((s, i) => (
                        <li key={i} className="text-sm text-white/80 flex">
                          <span className="mr-2 opacity-50">{i + 1}.</span>
                          {safeRender(s)}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-4 bg-black/20 rounded-xl">
                    <h3 className="text-xs font-bold uppercase opacity-50 mb-2">
                      Wisdom
                    </h3>
                    <p className="text-sm text-white/80">
                      {safeRender(selected.analysis.professionalAdvice)}
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <div className="h-12"></div>
    </div>
  );
};

// --- MODULE 2: Navigator ---
const NavigatorModule = () => {
  const { theme, showMessage } = useAppContext();
  const [inputs, setInputs] = useState({
    skills: '',
    interests: '',
    personality: '',
  });
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  const simulate = async () => {
    if (!inputs.skills) return showMessage('Fill all fields', 'info');
    setLoading(true);
    try {
      const sys = `Futurist Career Strategist. Generate 3 distinct life paths. JSON: paths array [title, fitScore(number), overview(2 sentences), keyStrengths(3 strings), roadmap(3 strings)].`;
      const res = await callAI(
        `Skills:${inputs.skills}, Interests:${inputs.interests}, Personality:${inputs.personality}`,
        sys,
        {
          type: 'OBJECT',
          properties: {
            paths: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  fitScore: { type: 'NUMBER' },
                  overview: { type: 'STRING' },
                  keyStrengths: { type: 'ARRAY', items: { type: 'STRING' } },
                  roadmap: { type: 'ARRAY', items: { type: 'STRING' } },
                },
              },
            },
          },
        }
      );
      if (res.paths)
        setResults(
          res.paths.map((p, i) => ({
            ...p,
            id: i,
            color: [
              'border-blue-500/30',
              'border-emerald-500/30',
              'border-amber-500/30',
            ][i % 3],
          }))
        );
    } catch (e) {
      showMessage(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-8">
      <div className="p-8 bg-black/40 rounded-2xl mb-12 border border-white/10">
        <h2 className={`text-3xl font-light mb-8 ${theme.accent}`}>
          Future Architect
        </h2>
        <div className="grid md:grid-cols-3 gap-6">
          {Object.keys(inputs).map((k) => (
            <div key={k}>
              <label className="block text-xs uppercase opacity-50 mb-2">
                {k}
              </label>
              <input
                className="w-full p-3 bg-white/5 border border-white/10 rounded-lg outline-none"
                value={inputs[k]}
                onChange={(e) => setInputs({ ...inputs, [k]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <button
          onClick={simulate}
          className="w-full mt-8 py-4 bg-white/10 hover:bg-white/20 rounded-xl font-bold uppercase"
          disabled={loading}
        >
          {loading ? 'Calculating...' : 'Simulate'}
        </button>
      </div>
      <div className="grid gap-8">
        {results.map((r) => (
          <motion.div
            key={r.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: r.id * 0.1 }}
            className={`p-8 rounded-2xl bg-black/20 border ${r.color} shadow-xl`}
          >
            <div className="flex justify-between mb-6">
              <div>
                <h3 className="text-2xl font-bold text-white">
                  {safeRender(r.title)}
                </h3>
                <p className="text-white/60 text-sm mt-1">
                  {safeRender(r.overview)}
                </p>
              </div>
              <span className="text-3xl font-black text-white/20">
                {safeRender(r.fitScore)}%
              </span>
            </div>
            <div className="grid md:grid-cols-2 gap-8">
              <div>
                <h4 className="text-xs font-bold uppercase opacity-40 mb-3">
                  Why You
                </h4>
                <ul className="space-y-2">
                  {r.keyStrengths?.map((s, i) => (
                    <li key={i} className="text-sm text-white/80 flex">
                      <span className="w-1.5 h-1.5 rounded-full bg-white/50 mr-3 mt-1.5"></span>
                      {safeRender(s)}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-bold uppercase opacity-40 mb-3">
                  First Steps
                </h4>
                <ul className="space-y-2">
                  {r.roadmap?.map((s, i) => (
                    <li key={i} className="text-sm text-white/80 flex">
                      <span className="mr-3 opacity-30">{i + 1}</span>
                      {safeRender(s)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
      <div className="h-12"></div>
    </div>
  );
};

// --- MODULE 3: Weaver ---
const WeaverModule = () => (
  <div className="max-w-4xl mx-auto p-20 text-center opacity-30 text-xl tracking-widest uppercase">
    Time Weaving In Progress
  </div>
);

// --- MODULE 4: Decoder ---
const DecoderModule = () => {
  const { theme, showMessage, db, userId, isDemoMode, appId } = useAppContext();
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [history, setHistory] = useState([]);
  const [context, setContext] = useState('');

  useEffect(() => {
    if (!userId) return;
    if (isDemoMode) {
      setHistory(mockLocalStorage.get('ai_mirror_dreams'));
      setContext(
        mockLocalStorage
          .get('ai_mirror_journals', 5)
          .map((j) => j.text)
          .join('\n')
      );
    } else if (db && appId) {
      const q = query(
        collection(db, `artifacts/${appId}/users/${userId}/dreams`),
        orderBy('timestamp', 'desc')
      );
      const unsub = onSnapshot(q, (s) =>
        setHistory(s.docs.map((d) => ({ id: d.id, ...d.data() })))
      );
      const qc = query(
        collection(db, `artifacts/${appId}/users/${userId}/journals`),
        orderBy('timestamp', 'desc'),
        limit(5)
      );
      const unsubc = onSnapshot(qc, (s) =>
        setContext(s.docs.map((d) => d.data().text).join('\n'))
      );
      return () => {
        unsub();
        unsubc();
      };
    }
  }, [db, userId, isDemoMode, appId]);

  const decode = async () => {
    if (!text.trim()) return;
    setLoading(true);
    try {
      const sys = `Master Jungian Analyst. Context: "${context}". Analyze dream. JSON: themes(array), symbolism(array), freudianAnalysis(100 words, latent content), jungianAnalysis(100 words, archetypes), wakingConnections(100 words, link to context), hiddenGateway(cryptic key).`;
      const res = await callAI(text, sys, {
        type: 'OBJECT',
        properties: {
          themes: { type: 'ARRAY', items: { type: 'STRING' } },
          symbolism: { type: 'ARRAY', items: { type: 'STRING' } },
          freudianAnalysis: { type: 'STRING' },
          jungianAnalysis: { type: 'STRING' },
          wakingConnections: { type: 'STRING' },
          hiddenGateway: { type: 'STRING' },
        },
      });

      const entry = { text, analysis: res };
      if (isDemoMode) mockLocalStorage.save('ai_mirror_dreams', entry);
      else
        await addDoc(
          collection(db, `artifacts/${appId}/users/${userId}/dreams`),
          { ...entry, timestamp: serverTimestamp() }
        );

      setAnalysis(res);
      setText('');
      showMessage('Decoded.', 'success');
    } catch (e) {
      showMessage(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-8">
      <div className="p-6 bg-black/30 rounded-xl shadow-2xl mb-8 border border-white/5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows="5"
          placeholder="Describe the dream..."
          className="w-full p-4 bg-white/5 border border-white/10 rounded-lg outline-none"
          disabled={loading}
        />
        <div className="flex justify-end mt-4">
          <button
            onClick={decode}
            className={`px-6 py-2 rounded-lg ${theme.glow} bg-white/10 hover:bg-white/20 font-bold`}
            disabled={loading}
          >
            {loading ? 'Divining...' : 'Decode'}
          </button>
        </div>
      </div>
      {analysis && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="space-y-6 mb-12"
        >
          <div className="flex flex-wrap gap-2 justify-center">
            {analysis.themes?.map((t) => (
              <span
                key={t}
                className="px-3 py-1 bg-purple-500/10 border border-purple-500/30 rounded-full text-xs text-purple-300 uppercase tracking-widest"
              >
                {safeRender(t)}
              </span>
            ))}
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            <div className="p-5 bg-red-900/10 border border-red-500/20 rounded-xl">
              <h3 className="text-red-200 mb-3 font-serif">Freud</h3>
              <p className="text-sm text-gray-400 leading-relaxed">
                {safeRender(analysis.freudianAnalysis)}
              </p>
            </div>
            <div className="p-5 bg-cyan-900/10 border border-cyan-500/20 rounded-xl">
              <h3 className="text-cyan-200 mb-3 font-serif">Jung</h3>
              <p className="text-sm text-gray-400 leading-relaxed">
                {safeRender(analysis.jungianAnalysis)}
              </p>
            </div>
            <div className="p-5 bg-amber-900/10 border border-amber-500/20 rounded-xl">
              <h3 className="text-amber-200 mb-3 font-serif">Waking Life</h3>
              <p className="text-sm text-gray-400 leading-relaxed">
                {safeRender(analysis.wakingConnections)}
              </p>
            </div>
          </div>
          <div className="p-6 bg-gradient-to-r from-purple-900/20 to-blue-900/20 border border-white/10 rounded-xl text-center">
            <h4 className="text-xs uppercase tracking-[0.3em] text-purple-300 mb-3">
              The Gateway
            </h4>
            <p className="text-lg italic text-white font-serif">
              "{safeRender(analysis.hiddenGateway)}"
            </p>
          </div>
        </motion.div>
      )}
      <div className="mt-12 pt-8 border-t border-white/10">
        <h3 className="text-xl font-light mb-6 text-white/40">Dream History</h3>
        <div className="grid gap-4">
          {dreamHistory.map((d) => (
            <div
              key={d.id}
              onClick={() => setAnalysis(d.analysis)}
              className="p-4 bg-white/5 rounded-lg cursor-pointer hover:bg-white/10"
            >
              <p className="text-sm opacity-60 truncate">
                {safeRender(d.text)}
              </p>
            </div>
          ))}
        </div>
      </div>
      <div className="h-12"></div>
    </div>
  );
};

// --- APP ---
const App = () => {
  const [route, setRoute] = useState('mirror');
  const renderRoute = () => {
    switch (route) {
      case 'mirror':
        return <MirrorModule />;
      case 'navigator':
        return <NavigatorModule />;
      case 'weaver':
        return <WeaverModule />;
      case 'decoder':
        return <DecoderModule />;
      default:
        return <MirrorModule />;
    }
  };
  return (
    <AppProvider>
      <main className="pl-20 xl:pl-64">
        <Sidebar setRoute={setRoute} currentRoute={route} />
        <AnimatePresence mode="wait">
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
          >
            {renderRoute()}
          </motion.div>
        </AnimatePresence>
        <AudioController />
      </main>
    </AppProvider>
  );
};

export default App;
