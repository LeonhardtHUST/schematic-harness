// DSH loads the bundled React instance and dispatches commands to its Host.
window.__ModuleLoader__.load({
  id: 'schematic-harness-dsh-verification',
  factory(require) {
    const { createElement: h, useState, useRef } = require('react');
    return {
      inject: ['slots', 'remote', 'remote.workspace', 'remote.session', 'remote.commands'],
      apply(ctx) {
        const key = 'harness-hdl';
        function Panel() {
          const [path, setPath] = useState('');
          const [sid, setSid] = useState(null);
          const [projects, setProjects] = useState([]);
          const [index, setIndex] = useState(0);
          const [source, setSource] = useState('');
          const [param, setParam] = useState('W=2');
          const [reading, setReading] = useState('');
          const [cert, setCert] = useState(null);
          const [busy, setBusy] = useState(false);
          const current = useRef(0);
          function update(set, value) {
            ++current.current;
            set(value);
            setCert(null);
            setReading('输入已更改，请重新核验');
          }
          async function run() {
            const turn = ++current.current;
            setBusy(true);
            setCert(null);
            setReading(sid ? 'Lean 正在核验' : '正在连接');
            const unwrap = (res, name) => {
              if (!res.ok) throw Error(name);
              return res.value;
            };
            try {
              let session = sid;
              if (!session) {
                const { workspace } = unwrap(
                  await ctx.remote.workspace.create({ path }),
                  'WORKSPACE',
                );
                session = unwrap(
                  await ctx.remote.session.create({ workspaceId: workspace.workspaceId }),
                  'SESSION',
                ).sessionId;
              }
              const send = async (req) =>
                JSON.parse(
                  unwrap(
                    await ctx.remote.commands.execute(
                      session,
                      '/hdlcheck ' + JSON.stringify(req),
                      [],
                    ),
                    'COMMAND',
                  ).result.text,
                );
              let data = await send(
                sid ? { action: 'verify', source, param, index } : { action: 'connect' },
              );
              for (let i = 0; data.ticket; i++) {
                await new Promise((resolve) => setTimeout(resolve, i === 0 ? 450 : 5000));
                data = await send({ action: 'status', ticket: data.ticket });
              }
              if (turn !== current.current) return;
              if (data.error) setReading(data.error);
              else if (!sid) {
                setSid(session);
                setProjects(data.projects);
                setReading('工程 r' + data.projects[0].revision);
              } else if (data.status === 'PROVED') {
                setCert(data.certificate);
                setReading('PROVED / 工程 r' + data.certificate.binding.document.revision);
              } else setReading(data.reason ?? data.status ?? 'CHECK_FAILED');
            } catch (e) {
              if (turn === current.current)
                setReading(
                  ['WORKSPACE', 'SESSION', 'COMMAND'].includes(e.message)
                    ? e.message
                    : 'CHECK_FAILED',
                );
            } finally {
              setBusy(false);
            }
          }
          return h(
            'section',
            {
              id: 'dsh-hdl',
              style: { padding: 32, overflow: 'auto', width: '100%', height: '100%' },
            },
            h('h2', { style: { fontSize: 21, fontWeight: 600 } }, 'tower / 多层时序验证'),
            sid
              ? h('textarea', {
                  id: 'hdl-source',
                  style: {
                    width: '100%',
                    fontFamily: 'monospace',
                    fontSize: 14,
                    height: 325,
                    border: '1px solid #8894a5',
                    padding: 12,
                    marginBlock: 14,
                  },
                  value: source,
                  onChange: (e) => update(setSource, e.target.value),
                })
              : h('input', {
                  placeholder: '临时工作区',
                  value: path,
                  onChange: (e) => setPath(e.target.value),
                }),
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 16 } },
              sid &&
                h(
                  'select',
                  {
                    id: 'hdl-project',
                    value: index,
                    onChange: (e) => update(setIndex, Number(e.target.value)),
                  },
                  ...projects.map((p, i) =>
                    h('option', { key: i, value: i }, p.title + ' r' + p.revision),
                  ),
                ),
              sid &&
                h(
                  'select',
                  {
                    id: 'hdl-param',
                    value: param,
                    onChange: (e) => update(setParam, e.target.value),
                  },
                  ...['W=1', 'W=2', 'W=3'].map((w) => h('option', { key: w }, w)),
                ),
              h(
                'button',
                {
                  id: 'hdl-submit',
                  style: {
                    background: '#244e8b',
                    color: 'white',
                    fontWeight: 500,
                    padding: '7px 16px',
                    borderRadius: 6,
                  },
                  disabled: busy || (sid ? !source : !path),
                  onClick: run,
                },
                sid ? '核验图稿' : '连接测试工程',
              ),
              h('output', { id: 'hdl-status' }, reading),
            ),
            cert &&
              h(
                'div',
                null,
                h(
                  'ul',
                  { style: { marginBlock: 16 } },
                  ...cert.proofs.map((p) =>
                    h(
                      'li',
                      { key: p.suite },
                      p.suite + ' / ' + p.goals.length + ' 项 / ' + p.axioms.length + ' 个公理',
                    ),
                  ),
                ),
                h(
                  'details',
                  null,
                  h('summary', null, '查看证明记录'),
                  h('pre', { id: 'hdl-proof' }, JSON.stringify(cert, null, 2)),
                ),
              ),
          );
        }
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key }, Panel));
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: key, order: 10, label: () => 'HDL Verification' },
            () => h('span', null, 'HDL'),
          ),
        );
      },
    };
  },
});
