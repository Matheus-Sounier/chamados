import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useToast } from "../hooks";
import type { Settings } from "../../shared/types";
import { Banner } from "../components/FieldError";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

/** Global settings: priority threshold, business hours, holidays and categories. */
export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [holidays, setHolidays] = useState("");
  const [categories, setCategories] = useState("");
  const [sectors, setSectors] = useState("");
  const [units, setUnits] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    api.settings().then((r) => {
      setSettings(r.settings);
      setHolidays(r.settings.businessHours.holidays.join("\n"));
      setCategories(r.settings.categories.join("\n"));
      setSectors(r.settings.sectors.join("\n"));
      setUnits(r.settings.units.join("\n"));
    }, setError);
  }, []);

  if (!settings) return <Banner error={error} />;
  const bh = settings.businessHours;
  const setBh = (patch: Partial<Settings["businessHours"]>) =>
    setSettings({ ...settings, businessHours: { ...bh, ...patch } });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.saveSettings({
        ...settings,
        businessHours: { ...bh, holidays: lines(holidays) },
        categories: lines(categories),
        sectors: lines(sectors),
        units: lines(units),
      });
      setSettings(r.settings);
      toast("Configurações salvas");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Configurações</h1>
          <p>Valem para toda a equipe. A contagem de prioridade só anda no horário de atendimento.</p>
        </div>
      </div>
      <form className="panel" onSubmit={save} style={{ maxWidth: 760, display: "grid", gap: "1.5rem" }}>
        <Banner error={error} />
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="pm">Minutos úteis até virar prioridade</label>
          <input
            id="pm"
            type="number"
            min={1}
            max={1440}
            value={settings.priorityMinutes}
            onChange={(e) => setSettings({ ...settings, priorityMinutes: Number(e.target.value) })}
            required
          />
        </div>

        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: "1rem" }}>
          <legend style={{ fontWeight: 650, marginBottom: "0.5rem" }}>Horário de atendimento da TI (horário de Manaus)</legend>
          <div className="form-grid" style={{ maxWidth: 420 }}>
            <div className="field">
              <label htmlFor="bs">Início</label>
              <input id="bs" type="time" value={bh.start} onChange={(e) => setBh({ start: e.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="be">Fim</label>
              <input id="be" type="time" value={bh.end === "24:00" ? "23:59" : bh.end} onChange={(e) => setBh({ end: e.target.value })} required />
            </div>
          </div>
          <div className="strip-tabs" role="group" aria-label="Dias de atendimento">
            {WEEKDAYS.map((d, i) => {
              const on = bh.workdays.includes(i);
              return (
                <button
                  type="button"
                  key={d}
                  aria-pressed={on}
                  onClick={() => setBh({ workdays: on ? bh.workdays.filter((x) => x !== i) : [...bh.workdays, i] })}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="hol">Feriados</label>
          <textarea id="hol" value={holidays} onChange={(e) => setHolidays(e.target.value)} placeholder="2026-12-25" rows={4} />
          <span className="hint">Uma data por linha, no formato AAAA-MM-DD. Nesses dias a contagem para.</span>
        </div>

        <div className="field">
          <label htmlFor="cat">Categorias</label>
          <textarea id="cat" value={categories} onChange={(e) => setCategories(e.target.value)} rows={6} />
          <span className="hint">Uma por linha. Aparecem no cadastro de chamados.</span>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="sec">Setores</label>
            <textarea id="sec" value={sectors} onChange={(e) => setSectors(e.target.value)} rows={10} />
            <span className="hint">Um por linha. O bot só aceita setores desta lista.</span>
          </div>
          <div className="field">
            <label htmlFor="uni">Unidades</label>
            <textarea id="uni" value={units} onChange={(e) => setUnits(e.target.value)} rows={10} />
            <span className="hint">Uma por linha, por exemplo VAC.</span>
          </div>
        </div>

        <div>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Salvando…" : "Salvar configurações"}
          </button>
        </div>
      </form>
    </>
  );
}
