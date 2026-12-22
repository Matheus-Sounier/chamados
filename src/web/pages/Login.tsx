import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, type Me } from "../api";
import { gsap, reducedMotion } from "../motion";
import { Banner } from "../components/FieldError";

/** Login screen. Its one orchestrated motion: a fuse burning down to the priority threshold. */
export function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const art = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!art.current || reducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap
        .timeline({ defaults: { ease: "power3.out" } })
        .from("h1", { y: 24, opacity: 0, duration: 0.8 })
        .from(".login-art p", { opacity: 0, duration: 0.6 }, "-=0.4")
        .fromTo(".fuse-fill", { width: "0%" }, { width: "100%", duration: 2.4, ease: "none" }, "-=0.2")
        .to(".fuse-fill", { backgroundColor: "#f0b323", duration: 0.25 })
        .from(".login-fuse .fuse-label", { opacity: 0, y: 6, duration: 0.4 }, "<");
    }, art);
    return () => ctx.revert();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin((await api.login(username, password)).admin);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-art" ref={art}>
        <div>
          <h1>Nenhum pedido esquecido na fila.</h1>
          <p>
            Os chamados que chegam pelo Gmail e pelo Google Chat ficam num só lugar. Se ninguém assumir no tempo
            combinado, o chamado ganha prioridade.
          </p>
        </div>
        <div className="login-fuse" aria-hidden="true">
          <div className="fuse-track">
            <div className="fuse-fill" style={{ width: "100%", background: "var(--signal)" }} />
          </div>
          <span className="fuse-label" style={{ color: "#f0b323", fontWeight: 650 }}>
            10 minutos sem resposta: prioridade
          </span>
        </div>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <h2>Entrar</h2>
          <Banner error={error} />
          <div className="field">
            <label htmlFor="u">Usuário</label>
            <input id="u" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
          </div>
          <div className="field">
            <label htmlFor="p">Senha</label>
            <input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Entrando…" : "Entrar"}
          </button>
        </form>
      </div>
    </div>
  );
}
