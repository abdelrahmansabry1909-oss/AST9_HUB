// ═══════════════════════════════════════════════════════════════
//  js/charts.js
//  Workstream C: Progress Visualization
//  Chart.js wrappers for AST9 score history, radar, gait timeline,
//  and dashboard sparklines. Uses existing CSS variables.
// ═══════════════════════════════════════════════════════════════

const Charts = (() => {

  // Chart.js instances — kept for destroy-on-re-render
  const _instances = {};

  // ── Colour tokens pulled from CSS vars ──────────────────────
  // The palette was written for the dark theme only (white grid and ticks, pale lime and teal lines), so on the light Porcelain pages the axes
  // and lines were nearly invisible. DARK is exactly what shipped; LIGHT is the same hues, darkened to read on white. _applyTheme() picks one
  // before every render (clients keep the dark palette unless they chose Light).
  const DARK = {
    lime: '#c8f04a', teal: '#3df5c1', amber: '#f5c842', rose: '#f5426c', blue: '#4290f5',
    gridLine: 'rgba(255,255,255,0.04)', tick: 'rgba(255,255,255,0.3)',
    tooltip: '#161b24', tipBorder: 'rgba(255,255,255,0.08)', tipTitle: '#f0f2f7', tipBody: 'rgba(255,255,255,0.6)',
  };
  const LIGHT = {
    lime: '#4D7C0F', teal: '#0F766E', amber: '#B45309', rose: '#BE123C', blue: '#1D4ED8',
    gridLine: 'rgba(11,36,27,0.10)', tick: '#3d5a4c',
    tooltip: '#0B241B', tipBorder: 'rgba(255,255,255,0.12)', tipTitle: '#FFFFFF', tipBody: 'rgba(255,255,255,0.86)',
  };
  const C = { ...DARK };
  function _applyTheme() {
    const cl = document.body.classList;
    const light = cl.contains('nc-bright') && (!cl.contains('nc-client') || cl.contains('nc-client-light'));
    Object.assign(C, light ? LIGHT : DARK);
    if (light) {
      const ink = (getComputedStyle(document.body).getPropertyValue('--text-secondary') || '').trim();
      if (ink) C.tick = ink;
    }
  }

  // ── Shared Chart.js defaults ─────────────────────────────────
  function _baseDefaults() {
    if (typeof Chart === 'undefined') return;
    _applyTheme();
    Chart.defaults.color            = C.tick;
    Chart.defaults.font.family      = "'Satoshi', 'DM Sans', sans-serif";
    Chart.defaults.font.size        = 11;
    Chart.defaults.plugins.legend.display = false;
    Chart.defaults.plugins.tooltip.backgroundColor = C.tooltip;
    Chart.defaults.plugins.tooltip.borderColor      = C.tipBorder;
    Chart.defaults.plugins.tooltip.borderWidth      = 1;
    Chart.defaults.plugins.tooltip.padding          = 10;
    Chart.defaults.plugins.tooltip.cornerRadius     = 8;
    Chart.defaults.plugins.tooltip.titleColor       = C.tipTitle;
    Chart.defaults.plugins.tooltip.bodyColor        = C.tipBody;
  }

  // An empty chart says why, instead of leaving a blank card: the container shows this message (see .chart-container.chart-empty).
  function _markEmpty(canvas, message) {
    const box = canvas.closest('.chart-container');
    if (!box) return;
    box.classList.add('chart-empty');
    if (message) box.style.setProperty('--empty-msg', JSON.stringify(message));
  }
  function _clearEmpty(canvas) {
    const box = canvas.closest('.chart-container');
    box?.classList.remove('chart-empty');
    box?.style.removeProperty('--empty-msg');
  }
  // On a touch screen a tooltip stays open after the finger lifts and covers the chart. Close it a moment after the touch ends.
  function _releaseTouchTooltip(chart, canvas) {
    if (canvas._ncRelease) canvas.removeEventListener('touchend', canvas._ncRelease);
    let t = null;
    canvas._ncRelease = () => {
      clearTimeout(t);
      t = setTimeout(() => { try { chart.setActiveElements([]); chart.tooltip.setActiveElements([], { x: 0, y: 0 }); chart.update('none'); } catch (_) { /* chart was replaced */ } }, 1800);
    };
    canvas.addEventListener('touchend', canvas._ncRelease, { passive: true });
  }

  function _destroy(key) {
    if (_instances[key]) { _instances[key].destroy(); delete _instances[key]; }
  }

  function _ensureChartJs(callback) {
    if (typeof Chart !== 'undefined') { _baseDefaults(); callback(); return; }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
    script.onload = () => { _baseDefaults(); callback(); };
    document.head.appendChild(script);
  }

  // ═══════════════════════════════════════════════════════════
  //  SCORE HISTORY — Line chart (5 dimensions over time)
  // ═══════════════════════════════════════════════════════════

  async function renderScoreHistory(clientId, canvasId = 'chart-score-history') {
    _ensureChartJs(async () => {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;

      const { data } = await sb
        .from('progress_snapshots')
        .select('session_date,rom_score,control_score,force_score,neurology_score,composite_score')
        .eq('client_id', clientId)
        .order('session_date', { ascending: true })
        .limit(20);

      if (!data?.length) {
        _destroy(canvasId);
        _markEmpty(canvas, 'No score history yet. Scores appear after the first generated session.');
        return;
      }
      _clearEmpty(canvas);

      const labels = data.map(r => new Date(r.session_date).toLocaleDateString('en-GB', { day:'numeric', month:'short' }));

      _destroy(canvasId);
      _instances[canvasId] = new Chart(canvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            _lineDataset('Composite', data.map(r => r.composite_score), C.lime, true),
            _lineDataset('ROM',       data.map(r => r.rom_score),       C.teal),
            _lineDataset('Control',   data.map(r => r.control_score),   C.amber),
            _lineDataset('Force',     data.map(r => r.force_score),     C.rose),
            _lineDataset('Neurology', data.map(r => r.neurology_score), C.blue),
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              display: true, position: 'bottom',
              labels: { usePointStyle: true, pointStyleWidth: 8, padding: 16, color: C.tick },
            },
            tooltip: {
              callbacks: {
                label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y?.toFixed(1)}%`,
              },
            },
          },
          scales: {
            x: { grid: { color: C.gridLine }, ticks: { maxRotation: 0 } },
            y: { min: 0, max: 100, grid: { color: C.gridLine },
              ticks: { callback: v => v + '%' } },
          },
        },
      });
      _releaseTouchTooltip(_instances[canvasId], canvas);
    });
  }

  function _lineDataset(label, data, color, thick = false) {
    return {
      label, data,
      borderColor:   color,
      backgroundColor: color + '18',
      borderWidth:   thick ? 2.5 : 1.5,
      pointRadius:   thick ? 4 : 2.5,
      pointHoverRadius: 6,
      tension:       0.4,
      fill:          thick,
    };
  }

  // ═══════════════════════════════════════════════════════════
  //  RADAR — Current vs Previous assessment
  // ═══════════════════════════════════════════════════════════

  async function renderRadar(clientId, canvasId = 'chart-radar') {
    _ensureChartJs(async () => {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;

      const { data } = await sb
        .from('progress_snapshots')
        .select('rom_score,control_score,force_score,neurology_score,session_date')
        .eq('client_id', clientId)
        .order('session_date', { ascending: false })
        .limit(2);

      if (!data?.length) {
        _destroy(canvasId);
        _markEmpty(canvas, 'Nothing to compare yet. This fills in once there are two assessments.');
        return;
      }
      _clearEmpty(canvas);

      const current  = data[0];
      const previous = data[1];
      const labels   = ['ROM', 'Control', 'Force', 'Neurology'];

      _destroy(canvasId);
      _instances[canvasId] = new Chart(canvas, {
        type: 'radar',
        data: {
          labels,
          datasets: [
            {
              label: 'Current',
              data:  [current.rom_score, current.control_score, current.force_score, current.neurology_score],
              borderColor:     C.lime,
              backgroundColor: C.lime + '22',
              pointBackgroundColor: C.lime,
              borderWidth: 2,
            },
            ...(previous ? [{
              label: 'Previous',
              data:  [previous.rom_score, previous.control_score, previous.force_score, previous.neurology_score],
              borderColor:     C.teal + '80',
              backgroundColor: C.teal + '0a',
              pointBackgroundColor: C.teal,
              borderWidth: 1.5,
              borderDash: [4, 3],
            }] : []),
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: !!previous, position: 'bottom', labels: { color: C.tick, padding: 12 } } },
          scales: {
            r: {
              min: 0, max: 100,
              grid: { color: C.gridLine },
              ticks: { display: false },
              pointLabels: { color: C.tick, font: { size: 11, weight: '600' } },
            },
          },
        },
      });
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  GAIT PHASE TIMELINE — Horizontal bar chart
  // ═══════════════════════════════════════════════════════════

  async function renderGaitTimeline(clientId, canvasId = 'chart-gait-timeline') {
    _ensureChartJs(async () => {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;

      const { data } = await sb
        .from('gait_assessments')
        .select('phase_deficiencies,created_at')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
        .limit(5);

      if (!data?.length) {
        _destroy(canvasId);
        _markEmpty(canvas, 'No gait sessions yet.');
        return;
      }

      const gaitPhases = ['loading_response','mid_stance','terminal_stance','pre_swing','initial_swing','mid_swing','terminal_swing'];
      const phaseLabels = ['Load Resp','Mid Stance','Term Stance','Pre-Swing','Init Swing','Mid Swing','Term Swing'];

      const sessions = data.reverse();
      const sessionLabels = sessions.map(s => new Date(s.created_at).toLocaleDateString('en-GB', { day:'numeric', month:'short' }));

      // Build dataset: one bar per gait phase, showing deficiency count per session
      const datasets = gaitPhases.map((phase, i) => ({
        label: phaseLabels[i],
        data:  sessions.map(s => {
          const defs = s.phase_deficiencies?.[phase] || [];
          return Array.isArray(defs) ? defs.length : 0;
        }),
        backgroundColor: `hsl(${i * 50}, 70%, 55%)`,
        borderRadius: 4,
      }));

      // All zeros is a real result (no deficits found), but a chart of nothing reads as broken. Say it plainly instead.
      const anyDeficit = datasets.some(d => d.data.some(v => v > 0));
      if (!anyDeficit) {
        _destroy(canvasId);
        _markEmpty(canvas, `No gait deficits recorded in the last ${sessions.length} session${sessions.length === 1 ? '' : 's'}.`);
        return;
      }
      _clearEmpty(canvas);

      _destroy(canvasId);
      _instances[canvasId] = new Chart(canvas, {
        type: 'bar',
        data: { labels: sessionLabels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: true, position: 'bottom', labels: { color: C.tick, padding: 10, boxWidth: 10 } },
            tooltip: { mode: 'index', intersect: false },
          },
          scales: {
            x: { stacked: true, grid: { color: C.gridLine } },
            y: { stacked: true, grid: { color: C.gridLine }, ticks: { stepSize: 1, callback: v => v + ' def' } },
          },
        },
      });
      _releaseTouchTooltip(_instances[canvasId], canvas);
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  SPARKLINE — Mini trend for dashboard client cards
  // ═══════════════════════════════════════════════════════════

  async function renderSparkline(clientId, canvasId, dimension = 'composite_score') {
    _ensureChartJs(async () => {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;

      const { data } = await sb
        .from('progress_snapshots')
        .select(`session_date,${dimension}`)
        .eq('client_id', clientId)
        .order('session_date', { ascending: true })
        .limit(8);

      if (!data?.length) return;

      const values = data.map(r => r[dimension] || 0);
      const trend  = values.length > 1 && values[values.length - 1] >= values[0];

      _destroy(canvasId);
      _instances[canvasId] = new Chart(canvas, {
        type: 'line',
        data: {
          labels: values.map(() => ''),
          datasets: [{
            data: values,
            borderColor:     trend ? C.lime : C.rose,
            backgroundColor: 'transparent',
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0.4,
          }],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { enabled: false } },
          scales: {
            x: { display: false },
            y: { display: false, min: 0, max: 100 },
          },
          animation: false,
        },
      });
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  WORKOUT WEEKLY — coach progress insights (render-only)
  //  Caller (WorkoutSession) computes the real weekly series from
  //  workout_sessions; this just draws sessions (bars) + avg
  //  intensity (line). No data access here.
  // ═══════════════════════════════════════════════════════════

  function renderWorkoutWeekly(series, canvasId = 'ws-weekly-chart') {
    if (!Array.isArray(series) || !series.length) return;
    _ensureChartJs(() => {
      const canvas = document.getElementById(canvasId);
      if (!canvas) return;

      // The module's defaults target the dark theme (white ticks); this view
      // renders on the bright coach theme, so resolve the active text token so
      // axis + legend labels stay legible on either theme. Palette-faithful.
      const ink = (getComputedStyle(document.body).getPropertyValue('--text-secondary') || '').trim() || C.tick;

      _destroy(canvasId);
      _instances[canvasId] = new Chart(canvas, {
        data: {
          labels: series.map(w => w.label),
          datasets: [
            {
              type: 'bar', label: 'Sessions', yAxisID: 'y',
              data: series.map(w => w.sessions),
              backgroundColor: C.teal + '55', borderColor: C.teal,
              borderWidth: 1, borderRadius: 4,
            },
            {
              type: 'line', label: 'Avg intensity', yAxisID: 'y1',
              data: series.map(w => w.avgIntensity),
              borderColor: C.amber, backgroundColor: 'transparent',
              borderWidth: 2, pointRadius: 3, pointHoverRadius: 5,
              tension: 0.4, spanGaps: true,
            },
          ],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: true, position: 'bottom',
              labels: { usePointStyle: true, pointStyleWidth: 8, padding: 14, color: ink } },
            tooltip: {
              callbacks: {
                label: ctx => ctx.dataset.label === 'Avg intensity'
                  ? ` Intensity: ${ctx.parsed.y == null ? '—' : ctx.parsed.y + '/10'}`
                  : ` Sessions: ${ctx.parsed.y}`,
              },
            },
          },
          scales: {
            x:  { grid: { color: C.gridLine }, ticks: { maxRotation: 0, color: ink } },
            y:  { position: 'left', beginAtZero: true, grid: { color: C.gridLine },
                  ticks: { stepSize: 1, precision: 0, color: ink } },
            y1: { position: 'right', min: 0, max: 10, grid: { drawOnChartArea: false },
                  ticks: { stepSize: 2, color: ink } },
          },
        },
      });
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  PROGRESS SNAPSHOT — save snapshot after each session
  // ═══════════════════════════════════════════════════════════

  async function saveSnapshot(clientId, assessmentId, scores, phase) {
    if (!clientId) return;
    try {
      await sb.from('progress_snapshots').insert({
        client_id:       clientId,
        assessment_id:   assessmentId || null,
        session_date:    new Date().toISOString().split('T')[0],
        rom_score:       scores.rom_score       || null,
        control_score:   scores.control_score   || null,
        force_score:     scores.force_score     || null,
        neurology_score: scores.neurology_score || null,
        composite_score: scores.composite_score || null,
        phase:           phase || null,
      });
    } catch(e) {
      console.warn('Charts.saveSnapshot (non-fatal):', e.message);
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  CLIENT PROGRESS PAGE — full render
  // ═══════════════════════════════════════════════════════════

  async function renderClientProgressPage(clientId) {
    if (!clientId) return;

    // Render into #progress-charts-root to preserve the client selector dropdown
    const root = document.getElementById('progress-charts-root');
    if (!root) return;

    // Update subtitle and export button without replacing the whole section
    const subtitle = document.querySelector('#section-progress .page-subtitle');
    const actions  = document.querySelector('#section-progress .page-actions');

    root.innerHTML = `
      <div class="grid-2" style="gap:var(--sp-5);margin-bottom:var(--sp-5)">
        <div class="card">
          <div class="card-header"><span class="card-title">Score History</span></div>
          <div class="chart-container" style="height:280px"><canvas id="chart-score-history"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><span class="card-title">Current vs Previous</span></div>
          <div class="chart-container" style="height:280px"><canvas id="chart-radar"></canvas></div>
        </div>
      </div>
      <div class="card" style="margin-bottom:var(--sp-5)">
        <div class="card-header"><span class="card-title">Gait Phase Deficits — Session History</span></div>
        <div class="chart-container" style="height:220px"><canvas id="chart-gait-timeline"></canvas></div>
      </div>`;

    // Resolve client name and update subtitle
    if (Auth.isAdminOrCoach()) {
      const { data: profile } = await sb.from('profiles').select('full_name,email').eq('id', clientId).single();
      if (subtitle && profile) subtitle.textContent = profile.full_name || profile.email;
    }

    // Inject/update the Export PDF button
    if (actions) {
      const sel = actions.querySelector('select');
      let exportBtn = actions.querySelector('.btn-export-pdf');
      if (!exportBtn) {
        exportBtn = document.createElement('button');
        exportBtn.className = 'btn btn-ghost btn-export-pdf';
        actions.insertBefore(exportBtn, sel);
      }
      exportBtn.textContent = '🖨 Export PDF';
      exportBtn.onclick = () => ProgressReport.generatePDF(clientId);
    }

    // Render all charts
    await Promise.all([
      renderScoreHistory(clientId),
      renderRadar(clientId),
      renderGaitTimeline(clientId),
    ]);
  }

  return {
    renderScoreHistory, renderRadar, renderGaitTimeline, renderSparkline,
    renderWorkoutWeekly, saveSnapshot, renderClientProgressPage,
  };

})();

window.Charts = Charts;
