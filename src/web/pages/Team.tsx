import { useEffect, useState, type FormEvent } from "react";
import { api, type AdminRow, type Me } from "../api";
import { useToast } from "../hooks";
import { fmtFull } from "../format";
import { Banner } from "../components/FieldError";

/** IT admin accounts (all with equal permissions in the MVP) and own password change. */
export function Team({ me }: { me: Me }) {
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [form, setForm] = useState({ name: "", username: "", password: "" });
  const [pw, setPw] = useState({ current: "", next: "" });
  const [error, setError] = useState<unknown>(null);
  const [pwError, setPwError] = useState<unknown>(null);
  const toast = useToast();

  useEffect(() => {
    api.admins().then((r) => setAdmins(r.admins), setError);
  }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const { admin } = await api.createAdmin(form);
      setAdmins((list) => [...list, admin]);
      setForm({ name: "", username: "", password: "" });
      toast(`Conta de ${admin.name} criada`);
    } catch (err) {
      setError(err);
    }
  };

  const toggle = async (a: AdminRow) => {
    setError(null);
    try {
      setAdmins((await api.setAdminActive(a.id, !a.active)).admins);
      toast(a.active ? `${a.name} desativado` : `${a.name} reativado`);
    } catch (err) {
      setError(err);
    }
  };

  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: "", next: "" });
      toast("Senha alterada");
    } catch (err) {
      setPwError(err);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Equipe de TI</h1>
          <p>Todos têm as mesmas permissões. Cada pessoa usa a própria conta, para o histórico mostrar quem fez o quê.</p>
        </div>
      </div>
      <Banner error={error} />
      <table className="plain" style={{ marginBottom: "2rem" }}>
        <thead>
          <tr>
            <th>Nome</th>
            <th>Usuário</th>
            <th>Desde</th>
            <th>Situação</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {admins.map((a) => (
            <tr key={a.id} style={{ opacity: a.active ? 1 : 0.55 }}>
              <td>
                {a.name}
                {a.id === me.id ? " (você)" : ""}
              </td>
              <td>{a.username}</td>
              <td>{fmtFull(a.createdAt)}</td>
              <td>{a.active ? "Ativo" : "Desativado"}</td>
              <td style={{ textAlign: "right" }}>
                {a.id !== me.id && (
                  <button className={`btn ${a.active ? "btn-danger" : ""}`} onClick={() => toggle(a)}>
                    {a.active ? "Desativar" : "Reativar"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: "grid", gap: "1.5rem", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
        <form className="panel" onSubmit={create} style={{ display: "grid", gap: "1rem" }}>
          <h3>Adicionar pessoa da TI</h3>
          <div className="field">
            <label htmlFor="n">Nome completo</label>
            <input id="n" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="un">Usuário de login</label>
            <input id="un" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="pw0">Senha inicial</label>
            <input id="pw0" type="password" minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" />
            <span className="hint">Pelo menos 10 caracteres. Passe para a pessoa por um canal seguro.</span>
          </div>
          <div>
            <button className="btn btn-primary">Adicionar</button>
          </div>
        </form>

        <form className="panel" onSubmit={changePw} style={{ display: "grid", gap: "1rem" }}>
          <h3>Trocar minha senha</h3>
          <Banner error={pwError} />
          <div className="field">
            <label htmlFor="pc">Senha atual</label>
            <input id="pc" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required autoComplete="current-password" />
          </div>
          <div className="field">
            <label htmlFor="pn">Nova senha</label>
            <input id="pn" type="password" minLength={10} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required autoComplete="new-password" />
          </div>
          <div>
            <button className="btn btn-primary">Trocar senha</button>
          </div>
        </form>
      </div>
    </>
  );
}
