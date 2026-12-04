import { AbacusElement, getWaitingLabel, needsInput } from './base.js';

// In-progress beads untouched for longer than this are shown as idle, not active WIP
const IDLE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
// How many ready, highest-priority open beads to pull to the top of Open
const UP_NEXT_COUNT = 5;
// Closed is a "recently done" list, not an archive
const RECENT_CLOSED_COUNT = 10;
import './abacus-kanban-column.js';
import './abacus-bead-card.js';
import './abacus-sort-dropdown.js';

class AbacusKanbanBoard extends AbacusElement {
  static get observedAttributes() {
    return ['beads', 'loading', 'project-id'];
  }

  constructor() {
    super();
    this._beads = [];
    this._projectId = null;
    this._cardPositions = new Map();
    this._collapsed = this._loadCollapsed();
    this._onlyNeedsInput = false;
  }

  _loadCollapsed() {
    try {
      const saved = localStorage.getItem('abacus-collapsed-columns');
      // Deferred starts collapsed: it's parked work, not something to scan daily
      return new Set(saved ? JSON.parse(saved) : ['deferred']);
    } catch (e) {
      return new Set(['deferred']);
    }
  }

  _toggleColumn(status) {
    if (this._collapsed.has(status)) {
      this._collapsed.delete(status);
    } else {
      this._collapsed.add(status);
    }
    try {
      localStorage.setItem('abacus-collapsed-columns', JSON.stringify([...this._collapsed]));
    } catch (e) {
      // Ignore storage errors
    }
    this.render();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'beads') {
      // Capture positions before re-render for FLIP animation
      if (this.shadowRoot) {
        this._capturePositions();
      }
      try {
        this._beads = JSON.parse(newVal || '[]');
      } catch (e) {
        this._beads = [];
      }
    } else if (name === 'project-id') {
      this._projectId = newVal;
    }
    if (this.shadowRoot) {
      this.render();
      // Animate cards that moved after render
      requestAnimationFrame(() => this._animateMovement());
    }
  }

  _capturePositions() {
    this._cardPositions.clear();
    this.shadowRoot.querySelectorAll('abacus-bead-card').forEach(card => {
      const beadId = card.getAttribute('bead-id');
      if (beadId) {
        this._cardPositions.set(this._cardKey(card), card.getBoundingClientRect());
      }
    });
  }

  // Bead IDs are only unique within a project, so key by both in the all-projects view
  _cardKey(card) {
    return `${card.getAttribute('project-id') || ''}:${card.getAttribute('bead-id')}`;
  }

  _animateMovement() {
    // Check for reduced motion preference
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    this.shadowRoot.querySelectorAll('abacus-bead-card').forEach(card => {
      const oldRect = this._cardPositions.get(this._cardKey(card));
      if (!oldRect) return;

      const newRect = card.getBoundingClientRect();
      const deltaX = oldRect.left - newRect.left;
      const deltaY = oldRect.top - newRect.top;

      // Skip if barely moved
      if (Math.abs(deltaX) < 10 && Math.abs(deltaY) < 10) return;

      // FLIP: First, Last, Invert, Play
      // Invert: position card at old location
      card.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
      card.style.transition = 'none';

      // Force reflow
      card.offsetHeight;

      // Play: animate to new position
      card.style.transition = 'transform var(--transition-card-move, 350ms ease-out)';
      card.style.transform = '';

      // Clean up after animation
      card.addEventListener('transitionend', () => {
        card.style.transition = '';
      }, { once: true });
    });
  }

  connectedCallback() {
    try {
      this._beads = JSON.parse(this.getAttribute('beads') || '[]');
    } catch (e) {
      this._beads = [];
    }
    this._projectId = this.getAttribute('project-id');
    super.connectedCallback();
  }

  _groupBeadsByStatus() {
    const groups = {
      open: [],
      in_progress: [],
      blocked: [],
      deferred: [],
      closed: []
    };
    const beads = this._onlyNeedsInput ? this._beads.filter(b => needsInput(b.labels)) : this._beads;
    // Beads waiting on the owner float to the top of every column (stable sort keeps the rest in order)
    const ordered = [...beads].sort((a, b) => needsInput(b.labels) - needsInput(a.labels));
    ordered.forEach(bead => {
      const status = bead.status || 'open';
      // Unknown statuses land in Open rather than vanishing from the board
      (groups[status] || groups.open).push(bead);
    });
    return groups;
  }

  _renderSkeletonCards() {
    return `
      <div class="skeleton skeleton-card"></div>
      <div class="skeleton skeleton-card"></div>
      <div class="skeleton skeleton-card"></div>
    `;
  }

  _idleDays(bead) {
    const updated = new Date(bead.updated_at || bead.created_at || 0).getTime();
    return Math.floor((Date.now() - updated) / DAY_MS);
  }

  /**
   * Split in-progress beads into active, idle (stale) and waiting (parked on a third party)
   * @param {Array} beads - In-progress beads
   * @returns {{active: Array, idle: Array, waiting: Array}}
   */
  _splitInProgress(beads) {
    const lanes = { active: [], idle: [], waiting: [] };
    beads.forEach(bead => {
      if (needsInput(bead.labels)) {
        // Stale because it's waiting on the owner, so keep it in their face rather than in Idle
        lanes.active.push(bead);
      } else if (getWaitingLabel(bead.labels)) {
        lanes.waiting.push(bead);
      } else if (this._idleDays(bead) > IDLE_AFTER_DAYS) {
        lanes.idle.push(bead);
      } else {
        lanes.active.push(bead);
      }
    });
    return lanes;
  }

  /**
   * Whether an open bead can be picked up: not an epic and no unfinished blocking dependency
   * @param {Object} bead - Open bead
   * @param {Map} statusByKey - "projectId:beadId" -> status, for every bead on the board
   * @returns {boolean}
   */
  _isReady(bead, statusByKey) {
    if (bead.type === 'epic') return false;
    return !(bead.dependencies || []).some(dep => {
      if (dep.type !== 'blocks') return false;
      const status = statusByKey.get(`${bead.projectId || ''}:${dep.target}`);
      // Blockers outside this board are unknown, so they don't hold the bead back
      return status !== undefined && status !== 'closed';
    });
  }

  /**
   * Split open beads into the few to pull next (ready, highest priority, oldest first) and the backlog
   * @param {Array} beads - Open beads
   * @returns {{upNext: Array, backlog: Array}}
   */
  _splitOpen(beads) {
    const statusByKey = new Map(this._beads.map(b => [`${b.projectId || ''}:${b.id}`, b.status]));
    const upNext = beads
      .filter(bead => this._isReady(bead, statusByKey))
      .sort((a, b) => (a.priority ?? 2) - (b.priority ?? 2) ||
        new Date(a.created_at || 0) - new Date(b.created_at || 0))
      .slice(0, UP_NEXT_COUNT);
    const picked = new Set(upNext);
    return { upNext, backlog: beads.filter(bead => !picked.has(bead)) };
  }

  _renderCard(bead, idleDays = 0) {
    return `
      <abacus-bead-card
        bead-id="${this.escapeHtml(bead.id)}"
        title="${this.escapeHtml(bead.title)}"
        priority="${bead.priority ?? 2}"
        type="${bead.type || 'task'}"
        status="${bead.status || 'open'}"
        ${bead.projectId ? `project-id="${this.escapeHtml(String(bead.projectId))}"` : ''}
        ${bead.projectName ? `project-name="${this.escapeHtml(bead.projectName)}"` : ''}
        ${bead.assignee ? `assignee="${this.escapeHtml(bead.assignee)}"` : ''}
        ${idleDays ? `idle-days="${idleDays}"` : ''}
        labels='${JSON.stringify(bead.labels || [])}'>
      </abacus-bead-card>
    `;
  }

  _renderColumnCards(status, beads) {
    const lane = (title, laneBeads, render, extraClass = '') => laneBeads.length === 0 ? '' :
      `<div class="lane-divider${extraClass}"><span>${title} · ${laneBeads.length}</span></div>` +
      laneBeads.map(render).join('');
    if (status === 'open') {
      // Pull from the top: the highest-priority beads that nothing is blocking, then the rest as sorted
      const { upNext, backlog } = this._splitOpen(beads);
      return lane('⭐ Up next', upNext, bead => this._renderCard(bead), ' lane-divider--first') +
        lane('Backlog', backlog, bead => this._renderCard(bead));
    }
    if (status === 'closed') {
      const recent = [...beads]
        .sort((a, b) => new Date(b.closed_at || b.updated_at || 0) - new Date(a.closed_at || a.updated_at || 0))
        .slice(0, RECENT_CLOSED_COUNT);
      const older = beads.length - recent.length;
      return recent.map(bead => this._renderCard(bead)).join('') +
        (older > 0 ? `<div class="lane-divider"><span>${older} older not shown</span></div>` : '');
    }
    if (status !== 'in_progress') {
      return beads.map(bead => this._renderCard(bead)).join('');
    }
    // Active work first, then stale beads, then beads parked on third parties
    const { active, idle, waiting } = this._splitInProgress(beads);
    return active.map(bead => this._renderCard(bead)).join('') +
      lane('💤 Idle', idle, bead => this._renderCard(bead, this._idleDays(bead))) +
      lane('⏳ Waiting', waiting, bead => this._renderCard(bead));
  }

  render() {
    const isLoading = this.hasAttribute('loading');
    const groups = this._groupBeadsByStatus();

    const statuses = ['open', 'in_progress', 'blocked', 'deferred', 'closed'];
    const collapsible = new Set(['deferred']);
    const isCollapsed = status => collapsible.has(status) && this._collapsed.has(status);
    const gridColumns = statuses.map(s => isCollapsed(s) ? '2.75rem' : 'minmax(0, 1fr)').join(' ');
    const lanes = this._splitInProgress(groups.in_progress);
    const needsInputCount = this._beads.filter(b => needsInput(b.labels) && b.status !== 'closed').length;

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: flex;
          flex-direction: column;
          height: 100%;
        }
        .board-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: var(--spacing-md);
          flex-shrink: 0;
          padding: 0 var(--spacing-xs);
          margin-bottom: var(--spacing-sm);
          border-bottom: 1px solid var(--color-border);
        }
        .kanban-columns {
          display: grid;
          grid-template-columns: ${gridColumns};
          gap: var(--spacing-md);
          flex: 1;
          min-height: 0;
        }
        .needs-input-pill {
          font-size: 0.8125rem;
          font-weight: 600;
          padding: 0.25rem 0.75rem;
          border-radius: 9999px;
          border: 2px solid var(--color-accent);
          background-color: transparent;
          color: var(--color-accent);
          cursor: pointer;
          transition: all var(--transition-fast);
        }
        .needs-input-pill:hover,
        .needs-input-pill[aria-pressed="true"] {
          background-color: var(--color-accent);
          color: var(--color-on-accent);
        }
        .lane-divider {
          display: flex;
          align-items: center;
          gap: var(--spacing-sm);
          margin: var(--spacing-md) 0 var(--spacing-sm);
          font-size: 0.6875rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--color-text-muted);
        }
        .lane-divider--first {
          margin-top: 0;
        }
        .lane-divider::before,
        .lane-divider::after {
          content: '';
          flex: 1;
          border-top: 1px dashed var(--color-border);
        }
        .skeleton {
          background: linear-gradient(90deg, var(--color-bg-tertiary) 25%, var(--color-border) 37%, var(--color-bg-tertiary) 63%);
          background-size: 400% 100%;
          animation: skeleton-loading 1.4s ease infinite;
          border-radius: var(--radius-md);
        }
        .skeleton-card {
          height: 120px;
          margin-bottom: var(--spacing-sm);
        }
        @keyframes skeleton-loading {
          0% { background-position: 100% 50%; }
          100% { background-position: 0 50%; }
        }
        @media (max-width: 1024px) {
          .kanban-columns { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 768px) {
          .kanban-columns { grid-template-columns: 1fr; gap: var(--spacing-lg); }
        }
      </style>
      ${this._projectId ? `
        <div class="board-toolbar">
          <abacus-sort-dropdown project-id="${this.escapeHtml(this._projectId)}"></abacus-sort-dropdown>
          ${needsInputCount > 0 || this._onlyNeedsInput ? `
            <button class="needs-input-pill" aria-pressed="${this._onlyNeedsInput}"
              title="${this._onlyNeedsInput ? 'Show all beads' : 'Show only beads waiting for your input'}">
              👋 ${needsInputCount} need${needsInputCount === 1 ? 's' : ''} you${this._onlyNeedsInput ? ' · show all' : ''}
            </button>
          ` : ''}
        </div>
      ` : ''}
      <div class="kanban-columns">
        ${statuses.map(status => `
          <abacus-kanban-column status="${status}" count="${groups[status].length}"
            ${status === 'in_progress' ? `waiting-count="${lanes.waiting.length}" idle-count="${lanes.idle.length}"` : ''}
            ${collapsible.has(status) ? 'collapsible' : ''}
            ${isCollapsed(status) ? 'collapsed' : ''}>
            ${isLoading ? this._renderSkeletonCards() : isCollapsed(status) ? '' : this._renderColumnCards(status, groups[status])}
          </abacus-kanban-column>
        `).join('')}
      </div>
    `;

    const pill = this.shadowRoot.querySelector('.needs-input-pill');
    if (pill) {
      pill.addEventListener('click', () => {
        this._onlyNeedsInput = !this._onlyNeedsInput;
        this.render();
      });
    }

    this.shadowRoot.querySelectorAll('abacus-kanban-column[collapsible]').forEach(column => {
      column.addEventListener('column-toggle', (e) => {
        e.stopPropagation();
        this._toggleColumn(e.detail.status);
      });
    });
  }
}

customElements.define('abacus-kanban-board', AbacusKanbanBoard);
