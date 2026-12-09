import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import "./App.css";

type Point = { x: number; y: number };
type Stroke = Point[];

const fieldIds = [
  "sb_username", "callsign", "aircraft", "dep_icao", "arr_icao",
  "date_utc", "dep_gate", "cruise_fl", "arr_gate",
  "dep_atis", "dep_wind", "dep_vis", "dep_sky", "dep_temp", "dep_qnh", "dep_rwy",
  "freq_del", "freq_gnd", "freq_twr", "freq_dep",
  "clr_sid", "clr_init_alt", "clr_exp_fl", "clr_squawk",
  "pushback", "taxi_out", "to_rwy", "init_hdg", "freq_ctr", "route",
  "arr_atis", "arr_wind", "arr_vis", "arr_sky", "arr_temp", "arr_qnh", "arr_rwy",
  "star", "approach", "da_mda", "msa",
  "freq_app", "freq_arr_twr", "freq_arr_gnd", "taxi_in", "atc_notes",
] as const;

type FieldId = (typeof fieldIds)[number];
type FieldValues = Record<FieldId, string>;

const initialValues = (): FieldValues =>
  Object.fromEntries(fieldIds.map((id) => [id, ""])) as FieldValues;

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function parseMetar(metar: string) {
  const out = { wind: "", vis: "", sky: "", temp: "", qnh: "" };
  const wind = metar.match(/\b(\d{3}|VRB)(\d{2,3})(G\d{2,3})?KT\b/);
  if (wind) out.wind = `${wind[1]}/${wind[2]}${wind[3] || ""} kt`;

  if (metar.includes("CAVOK") || / 9999( |$)/.test(metar)) {
    out.vis = "10+ km";
  } else {
    const sm = metar.match(/\b(\d{1,2}SM)\b/);
    const meters = metar.match(/\s(\d{4})\s/);
    if (sm) out.vis = sm[1];
    else if (meters) out.vis = `${meters[1]} m`;
  }

  const sky = metar.match(/\b(FEW|SCT|BKN|OVC|VV)\d{3}(CB|TCU)?\b/g);
  if (sky) out.sky = sky.join(" ");
  else if (metar.includes("CAVOK") || metar.includes("SKC") || metar.includes("CLR")) {
    out.sky = "CAVOK / CLR";
  }

  const temperature = metar.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (temperature) out.temp = `${temperature[1]}/${temperature[2]} C`;

  const qnh = metar.match(/\b(Q\d{4}|A\d{4})\b/);
  if (qnh) {
    out.qnh = qnh[1].startsWith("Q")
      ? `${qnh[1].slice(1)} hPa`
      : `${(Number.parseInt(qnh[1].slice(1), 10) / 100).toFixed(2)} inHg`;
  }
  return out;
}

function App() {
  const [values, setValues] = useState<FieldValues>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ag268_vatsim_kneeboard_v1") || "{}") as Record<string, unknown>;
      const next = initialValues();
      fieldIds.forEach((id) => {
        if (typeof saved[id] === "string") next[id] = saved[id];
      });
      return next;
    } catch {
      return initialValues();
    }
  });
  const [theme, setTheme] = useState<"light" | "dark">(
    () => (localStorage.getItem("ag268_kb_theme") === "dark" ? "dark" : "light"),
  );
  const [status, setStatus] = useState("Ready");
  const [utcClock, setUtcClock] = useState("UTC --:--Z");
  const [depMetar, setDepMetar] = useState("DEP METAR: Not loaded");
  const [arrMetar, setArrMetar] = useState("ARR METAR: Not loaded");
  const [penOn, setPenOn] = useState(false);
  const [eraserOn, setEraserOn] = useState(false);
  const [undoEnabled, setUndoEnabled] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const undoStackRef = useRef<Stroke[][]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const erasingRef = useRef(false);
  const autoFilledRef = useRef<Record<string, string>>({});
  const resizeFrameRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("ag268_kb_theme", theme);
  }, [theme]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ag268_vatsim_kneeboard_v1") || "{}") as Record<string, unknown>;
      if (typeof saved.dep_metar_raw === "string") setDepMetar(saved.dep_metar_raw);
      if (typeof saved.arr_metar_raw === "string") setArrMetar(saved.arr_metar_raw);
      if (typeof saved._auto === "object" && saved._auto !== null) {
        autoFilledRef.current = saved._auto as Record<string, string>;
      }
    } catch {
      // Ignore corrupted saved state.
    }

    const updateClock = () => {
      const now = new Date();
      setUtcClock(
        `UTC ${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}Z`,
      );
    };
    updateClock();
    const timer = window.setInterval(updateClock, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const data: Record<string, string> = { ...values, dep_metar_raw: depMetar, arr_metar_raw: arrMetar };
    (data as Record<string, unknown>)._auto = autoFilledRef.current;
    localStorage.setItem("ag268_vatsim_kneeboard_v1", JSON.stringify(data));
  }, [values, depMetar, arrMetar]);

  const updateValue = (id: FieldId, value: string) => {
    setValues((current) => ({ ...current, [id]: value }));
  };

  const setAutoField = (id: FieldId, value: unknown) => {
    const next = text(value);
    setValues((current) => {
      const currentValue = current[id];
      const previousAuto = autoFilledRef.current[id];
      if (next) {
        if (!currentValue || !previousAuto || currentValue === previousAuto) {
          autoFilledRef.current[id] = next;
          return { ...current, [id]: next };
        }
        return current;
      }
      if (previousAuto !== undefined && currentValue === previousAuto) {
        const cleared = { ...current, [id]: "" };
        delete autoFilledRef.current[id];
        return cleared;
      }
      return current;
    });
  };

  const appendText = (id: FieldId, snippet: string) => {
    setValues((current) => {
      const old = current[id];
      const needsSpace = old.length > 0 && !old.endsWith(" ") && !old.endsWith("\n");
      return { ...current, [id]: `${old}${needsSpace ? " " : ""}${snippet}` };
    });
  };

  const applyMetar = (prefix: "dep" | "arr", label: "DEP" | "ARR", metarValue: unknown) => {
    const metar = text(metarValue);
    if (prefix === "dep") setDepMetar(metar ? `${label} METAR: ${metar}` : `${label} METAR: Not loaded`);
    else setArrMetar(metar ? `${label} METAR: ${metar}` : `${label} METAR: Not loaded`);

    const parsed = metar ? parseMetar(metar) : { wind: "", vis: "", sky: "", temp: "", qnh: "" };
    setAutoField(`${prefix}_wind` as FieldId, parsed.wind);
    setAutoField(`${prefix}_vis` as FieldId, parsed.vis);
    setAutoField(`${prefix}_sky` as FieldId, parsed.sky);
    setAutoField(`${prefix}_temp` as FieldId, parsed.temp);
    setAutoField(`${prefix}_qnh` as FieldId, parsed.qnh);
  };

  const importSimBrief = async () => {
    const user = values.sb_username.trim();
    if (!user) {
      setStatus("Enter SimBrief username/ID first");
      return;
    }
    setStatus("Fetching SimBrief OFP...");
    try {
      const param = /^\d+$/.test(user)
        ? `userid=${encodeURIComponent(user)}`
        : `username=${encodeURIComponent(user)}`;
      const response = await fetch(
        `https://www.simbrief.com/api/xml.fetcher.php?${param}&json=1`,
      );
      if (!response.ok) throw new Error("Network response failed");
      const data = record(await response.json());
      const fetchResult = record(data.fetch);
      if (text(fetchResult.status) && text(fetchResult.status) !== "Success") {
        setStatus(`SimBrief: ${text(fetchResult.status)}`);
        return;
      }

      const general = record(data.general);
      const origin = record(data.origin);
      const destination = record(data.destination);
      const atc = record(data.atc);
      const aircraft = record(data.aircraft);

      setAutoField("callsign", atc.callsign);
      setAutoField("aircraft", aircraft.icaocode);
      setAutoField("dep_icao", origin.icao_code);
      setAutoField("arr_icao", destination.icao_code);
      setAutoField("date_utc", new Date().toUTCString().slice(5, 16));

      const altitude = Number.parseInt(text(general.initial_altitude), 10);
      const initialAltitude = altitude > 0 ? `FL${Math.round(altitude / 100)}` : "";
      setAutoField("cruise_fl", initialAltitude);
      setAutoField("clr_exp_fl", initialAltitude);
      setAutoField("dep_rwy", origin.plan_rwy);
      setAutoField("to_rwy", origin.plan_rwy);
      setAutoField("arr_rwy", destination.plan_rwy);
      setAutoField("clr_sid", general.sid_ident);
      setAutoField("star", general.star_ident);
      setAutoField("route", general.route);
      applyMetar("dep", "DEP", origin.metar);
      applyMetar("arr", "ARR", destination.metar);

      setStatus(
        `Loaded ${text(origin.icao_code) || "----"} \u2192 ${text(destination.icao_code) || "----"}`,
      );
    } catch (error) {
      console.error(error);
      setStatus("Error fetching SimBrief OFP");
    }
  };

  const fetchVatsimAtc = async () => {
    const dep = values.dep_icao.trim().toUpperCase();
    const arr = values.arr_icao.trim().toUpperCase();
    if (!dep && !arr) {
      setStatus("Enter Departure or Arrival ICAO first");
      return;
    }

    setStatus("Checking live VATSIM ATC...");
    try {
      const response = await fetch("https://data.vatsim.net/v3/vatsim-data.json");
      if (!response.ok) throw new Error("Network response failed");
      const data = record(await response.json());
      const controllers = Array.isArray(data.controllers) ? data.controllers : [];
      let found = 0;

      const findFrequency = (icao: string, suffix: string) => {
        const match = controllers.find((item) => {
          const controller = record(item);
          const callsign = text(controller.callsign).toUpperCase();
          return callsign.startsWith(icao) && callsign.endsWith(suffix);
        });
        return match ? text(record(match).frequency) : "";
      };
      const fill = (id: FieldId, frequency: string) => {
        if (!frequency) {
          setAutoField(id, "");
          return;
        }
        setAutoField(id, frequency);
        found += 1;
      };

      if (dep) {
        fill("freq_del", findFrequency(dep, "_DEL"));
        fill("freq_gnd", findFrequency(dep, "_GND"));
        fill("freq_twr", findFrequency(dep, "_TWR"));
        fill("freq_dep", findFrequency(dep, "_APP") || findFrequency(dep, "_DEP"));
      }
      if (arr) {
        fill("freq_app", findFrequency(arr, "_APP"));
        fill("freq_arr_twr", findFrequency(arr, "_TWR"));
        fill("freq_arr_gnd", findFrequency(arr, "_GND"));
      }
      setStatus(
        found
          ? `VATSIM ATC: ${found} frequenc${found === 1 ? "y" : "ies"} online`
          : "VATSIM ATC: no controllers online",
      );
    } catch (error) {
      console.error(error);
      setStatus("Could not reach VATSIM data feed");
    }
  };

  const pushUndo = () => {
    undoStackRef.current.push(strokesRef.current.map((stroke) => stroke.map((point) => ({ ...point }))));
    if (undoStackRef.current.length > 50) undoStackRef.current.shift();
    setUndoEnabled(true);
  };

  const redrawInk = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
    const cssWidth = canvas.width / window.devicePixelRatio;
    const cssHeight = canvas.height / window.devicePixelRatio;
    context.strokeStyle = theme === "dark" ? "#fbbf24" : "#1d4ed8";
    context.fillStyle = context.strokeStyle;
    context.lineCap = "round";
    context.lineJoin = "round";

    strokesRef.current.forEach((stroke) => {
      if (!stroke.length) return;
      if (stroke.length === 1) {
        context.beginPath();
        context.arc(stroke[0].x * cssWidth, stroke[0].y * cssHeight, 2.2, 0, Math.PI * 2);
        context.fill();
        return;
      }
      context.lineWidth = 2.2;
      context.beginPath();
      context.moveTo(stroke[0].x * cssWidth, stroke[0].y * cssHeight);
      for (let i = 1; i < stroke.length; i += 1) {
        context.lineTo(stroke[i].x * cssWidth, stroke[i].y * cssHeight);
      }
      context.stroke();
    });
  };

  const resizeCanvas = () => {
    const canvas = canvasRef.current;
    const sheet = sheetRef.current;
    if (!canvas || !sheet) return;
    const rect = sheet.getBoundingClientRect();
    canvas.width = Math.round(rect.width * window.devicePixelRatio);
    canvas.height = Math.round(rect.height * window.devicePixelRatio);
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    const context = canvas.getContext("2d");
    if (context) context.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
    redrawInk();
  };

  useEffect(() => {
    resizeCanvas();
    const scheduleResize = () => {
      if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = window.requestAnimationFrame(() => {
        resizeCanvas();
        resizeFrameRef.current = null;
      });
    };
    window.addEventListener("resize", scheduleResize);
    return () => window.removeEventListener("resize", scheduleResize);
  }, [theme]);

  const normalizedPoint = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  };

  const startInk = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!penOn && !eraserOn) return;
    if (event.pointerType === "touch") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    canvas?.setPointerCapture(event.pointerId);

    if (eraserOn) {
      erasingRef.current = true;
      eraseAt(normalizedPoint(event));
      return;
    }
    pushUndo();
    activeStrokeRef.current = [normalizedPoint(event)];
  };

  const eraseAt = (point: Point) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cssWidth = canvas.width / window.devicePixelRatio;
    const cssHeight = canvas.height / window.devicePixelRatio;
    const radius = 12;
    const keep = strokesRef.current.filter((stroke) =>
      !stroke.some((strokePoint) => {
        const dx = (strokePoint.x - point.x) * cssWidth;
        const dy = (strokePoint.y - point.y) * cssHeight;
        return Math.sqrt(dx * dx + dy * dy) <= radius;
      }),
    );
    if (keep.length !== strokesRef.current.length) {
      strokesRef.current = keep;
      redrawInk();
    }
  };

  const moveInk = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (eraserOn && erasingRef.current) {
      eraseAt(normalizedPoint(event));
      return;
    }
    if (!penOn || !activeStrokeRef.current) return;
    activeStrokeRef.current.push(normalizedPoint(event));
    redrawInk();
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const cssWidth = canvas.width / window.devicePixelRatio;
    const cssHeight = canvas.height / window.devicePixelRatio;
    const stroke = activeStrokeRef.current;
    context.strokeStyle = theme === "dark" ? "#fbbf24" : "#1d4ed8";
    context.lineWidth = 2.2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    const start = stroke[Math.max(0, stroke.length - 2)];
    context.moveTo(start.x * cssWidth, start.y * cssHeight);
    const end = stroke[stroke.length - 1];
    context.lineTo(end.x * cssWidth, end.y * cssHeight);
    context.stroke();
  };

  const endInk = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (activeStrokeRef.current) {
      strokesRef.current.push(activeStrokeRef.current);
      activeStrokeRef.current = null;
      redrawInk();
    }
    erasingRef.current = false;
  };

  const undoInk = () => {
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    strokesRef.current = previous;
    setUndoEnabled(undoStackRef.current.length > 0);
    redrawInk();
  };

  const clearInk = (ask = true) => {
    if (ask && strokesRef.current.length && !window.confirm("Clear all handwritten ink from the sheet?")) return;
    if (ask && strokesRef.current.length) pushUndo();
    if (!ask) {
      undoStackRef.current = [];
      setUndoEnabled(false);
    }
    strokesRef.current = [];
    activeStrokeRef.current = null;
    redrawInk();
  };

  const togglePen = () => {
    setPenOn((current) => {
      if (!current) setEraserOn(false);
      setStatus(!current ? "Pen on — draw with Apple Pencil" : "Pen off — typing enabled");
      return !current;
    });
  };

  const toggleEraser = () => {
    setEraserOn((current) => {
      if (!current) setPenOn(false);
      setStatus(!current ? "Eraser on — touch a stroke to remove it" : "Eraser off");
      return !current;
    });
  };

  const resetSheet = () => {
    if (!window.confirm("Clear all flight notes for a new flight?")) return;
    const savedUsername = values.sb_username;
    setValues({ ...initialValues(), sb_username: savedUsername });
    autoFilledRef.current = {};
    setDepMetar("DEP METAR: Not loaded");
    setArrMetar("ARR METAR: Not loaded");
    setStatus("Sheet cleared");
    clearInk(false);
  };

  const cell = (id: FieldId, label: string, options?: { upper?: boolean; maxLength?: number }) => (
    <div className="cell">
      <div className="cell-label">{label}</div>
      <input
        type="text"
        id={id}
        value={values[id]}
        maxLength={options?.maxLength}
        className={options?.upper ? "uppercase" : ""}
        onChange={(event) => updateValue(id, event.currentTarget.value)}
      />
    </div>
  );

  const textarea = (id: FieldId, label: string, rows: number, upper = false) => (
    <div className="cell">
      <div className="cell-label">{label}</div>
      <textarea
        id={id}
        value={values[id]}
        rows={rows}
        className={upper ? "uppercase" : ""}
        onChange={(event) => updateValue(id, event.currentTarget.value)}
      />
    </div>
  );

  return (
    <>
      <div className="toolbar no-print">
        <div className="toolbar-group">
          <input
            type="text"
            id="sb_username"
            value={values.sb_username}
            aria-label="SimBrief username or ID"
            onChange={(event) => updateValue("sb_username", event.currentTarget.value)}
          />
          <button type="button" className="btn btn-primary" onClick={importSimBrief}>Import SimBrief</button>
          <button type="button" className="btn btn-secondary" onClick={fetchVatsimAtc}>VATSIM ATC</button>
          <span id="status_msg" className="status-msg">{status}</span>
        </div>
        <div className="toolbar-group">
          <button type="button" className={`btn btn-secondary ${penOn ? "btn-pen-active" : ""}`} onClick={togglePen} aria-pressed={penOn}>
            Pen: {penOn ? "On (Draw)" : "Off"}
          </button>
          <button type="button" className={`btn btn-secondary ${eraserOn ? "btn-eraser-active" : ""}`} onClick={toggleEraser} aria-pressed={eraserOn}>
            Eraser: {eraserOn ? "On" : "Off"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={undoInk} disabled={!undoEnabled}>Undo</button>
          <button type="button" className="btn btn-secondary" onClick={() => clearInk()}>Clear Ink</button>
          <button type="button" className="btn btn-secondary" onClick={() => setTheme((current) => (current === "light" ? "dark" : "light"))}>
            {theme === "light" ? "Night Mode" : "Day Mode"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => window.print()}>Print / PDF</button>
          <button type="button" className="btn btn-danger" onClick={resetSheet}>New Flight</button>
        </div>
      </div>

      <div className="sheet-wrapper">
        <div
          ref={sheetRef}
          className={`kneeboard ${penOn ? "pen-on" : ""} ${eraserOn ? "eraser-on" : ""}`}
        >
          <div className="kb-header">
            <div>
              <div className="kb-title">AVIATION GEEK268 / VATSIM — IFR FLIGHT NOTES</div>
              <div className="kb-subtitle">PILOT KNEEBOARD • SIMULATION USE ONLY</div>
            </div>
            <div className="kb-subtitle" id="utc_clock">{utcClock}</div>
          </div>

          <div className="grid-row cols-4">
            {cell("callsign", "Callsign", { upper: true })}
            {cell("aircraft", "Aircraft", { upper: true })}
            {cell("dep_icao", "Departure ICAO", { upper: true, maxLength: 4 })}
            {cell("arr_icao", "Destination ICAO", { upper: true, maxLength: 4 })}
          </div>
          <div className="grid-row cols-4">
            {cell("date_utc", "Date / UTC")}
            {cell("dep_gate", "Dep Gate / Stand", { upper: true })}
            {cell("cruise_fl", "Cruise FL", { upper: true })}
            {cell("arr_gate", "Arr Gate / Stand", { upper: true })}
          </div>

          <div className="section-bar">01 / DEPARTURE ATIS</div>
          <div className="grid-row cols-7">
            {cell("dep_atis", "ATIS Info", { upper: true, maxLength: 2 })}
            {cell("dep_wind", "Wind / Gust")}
            {cell("dep_vis", "Visibility")}
            {cell("dep_sky", "Sky / Clouds", { upper: true })}
            {cell("dep_temp", "Temp / DP")}
            {cell("dep_qnh", "QNH / Altim")}
            {cell("dep_rwy", "Runway", { upper: true })}
          </div>
          <div className="metar-strip" id="dep_metar_raw">{depMetar}</div>

          <div className="section-bar">02 / IFR CLEARANCE</div>
          <div className="grid-row cols-4">
            {cell("freq_del", "Delivery Freq")}
            {cell("freq_gnd", "Ground Freq")}
            {cell("freq_twr", "Tower Freq")}
            {cell("freq_dep", "Departure Freq")}
          </div>
          <div className="grid-row cols-4">
            {cell("clr_sid", "Cleared To / SID", { upper: true })}
            {cell("clr_init_alt", "Initial Altitude", { upper: true })}
            {cell("clr_exp_fl", "Expected FL", { upper: true })}
            {cell("clr_squawk", "Squawk", { maxLength: 4 })}
          </div>
          <div className="grid-row cols-2">
            {cell("pushback", "Pushback / Start")}
            <div className="cell">
              <div className="cell-label">Taxi to RWY / Via / Hold Short</div>
              <input
                type="text"
                id="taxi_out"
                value={values.taxi_out}
                onChange={(event) => updateValue("taxi_out", event.currentTarget.value)}
              />
              <div className="chip-bar">
                <button type="button" className="chip" onClick={() => appendText("taxi_out", "RWY ")}>+RWY</button>
                <button type="button" className="chip" onClick={() => appendText("taxi_out", "via ")}>+VIA</button>
                <button type="button" className="chip" onClick={() => appendText("taxi_out", "H/S ")}>+H/S</button>
              </div>
            </div>
          </div>

          <div className="section-bar">03 / DEPARTURE &amp; ENROUTE</div>
          <div className="grid-row cols-3">
            {cell("to_rwy", "Takeoff RWY / Int", { upper: true })}
            {cell("init_hdg", "Initial Heading / Fix", { upper: true })}
            {cell("freq_ctr", "Center / Next Freq")}
          </div>
          <div className="grid-row one-col">
            {textarea("route", "Filed Route & Enroute Restrictions", 2, true)}
          </div>

          <div className="section-bar">04 / ARRIVAL ATIS</div>
          <div className="grid-row cols-7">
            {cell("arr_atis", "ATIS Info", { upper: true, maxLength: 2 })}
            {cell("arr_wind", "Wind / Gust")}
            {cell("arr_vis", "Visibility")}
            {cell("arr_sky", "Sky / Clouds", { upper: true })}
            {cell("arr_temp", "Temp / DP")}
            {cell("arr_qnh", "QNH / Altim")}
            {cell("arr_rwy", "Runway", { upper: true })}
          </div>
          <div className="metar-strip" id="arr_metar_raw">{arrMetar}</div>

          <div className="section-bar">05 / ARRIVAL &amp; APPROACH</div>
          <div className="grid-row cols-4">
            {cell("star", "STAR / Transition", { upper: true })}
            {cell("approach", "Approach / RWY / ILS", { upper: true })}
            {cell("da_mda", "DA / MDA", { upper: true })}
            {cell("msa", "MSA", { upper: true })}
          </div>
          <div className="grid-row cols-4">
            {cell("freq_app", "Approach Freq")}
            {cell("freq_arr_twr", "Arrival Tower Freq")}
            {cell("freq_arr_gnd", "Arrival Ground Freq")}
            {cell("taxi_in", "Exit / Taxi to Stand")}
          </div>
          <div className="grid-row one-col last-row">
            <div className="cell">
              <div className="cell-label">Descent / Vectors / Speed / ATC Notes</div>
              <textarea
                id="atc_notes"
                value={values.atc_notes}
                rows={3}
                onChange={(event) => updateValue("atc_notes", event.currentTarget.value)}
              />
              <div className="chip-bar">
                <button type="button" className="chip" onClick={() => appendText("atc_notes", "Descend FL")}>+Descend FL</button>
                <button type="button" className="chip" onClick={() => appendText("atc_notes", "Descend ")}>+Descend ft</button>
                <button type="button" className="chip" onClick={() => appendText("atc_notes", "HDG ")}>+HDG</button>
                <button type="button" className="chip" onClick={() => appendText("atc_notes", "SPD ")}>+SPD</button>
                <button type="button" className="chip" onClick={() => appendText("atc_notes", "Cleared ILS ")}>+Cleared ILS</button>
              </div>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            id="ink_canvas"
            className="ink-layer"
            aria-hidden="true"
            onPointerDown={startInk}
            onPointerMove={moveInk}
            onPointerUp={endInk}
            onPointerCancel={endInk}
          />
        </div>
      </div>
    </>
  );
}

export default App;
