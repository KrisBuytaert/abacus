import { AbacusElement } from './base.js';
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
      closed: []
    };
    this._beads.forEach(bead => {
      const status = bead.status || 'open';
      if (groups[status]) {
        groups[status].push(bead);
      }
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

  render() {
    const isLoading = this.hasAttribute('loading');
    const groups = this._groupBeadsByStatus();

    const statuses = ['open', 'in_progress', 'blocked', 'closed'];

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: flex;
          flex-direction: column;
          height: 100%;
        }
        .board-toolbar {
          flex-shrink: 0;
          padding: 0 var(--spacing-xs);
          margin-bottom: var(--spacing-sm);
          border-bottom: 1px solid var(--color-border);
        }
        .kanban-columns {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: var(--spacing-md);
          flex: 1;
          min-height: 0;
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
        </div>
      ` : ''}
      <div class="kanban-columns">
        ${statuses.map(status => `
          <abacus-kanban-column status="${status}" count="${groups[status].length}">
            ${isLoading ? this._renderSkeletonCards() : groups[status].map(bead => `
              <abacus-bead-card
                bead-id="${this.escapeHtml(bead.id)}"
                title="${this.escapeHtml(bead.title)}"
                priority="${bead.priority ?? 2}"
                type="${bead.type || 'task'}"
                status="${bead.status || 'open'}"
                ${bead.projectId ? `project-id="${this.escapeHtml(String(bead.projectId))}"` : ''}
                ${bead.projectName ? `project-name="${this.escapeHtml(bead.projectName)}"` : ''}
                ${bead.assignee ? `assignee="${this.escapeHtml(bead.assignee)}"` : ''}
                labels='${JSON.stringify(bead.labels || [])}'>
              </abacus-bead-card>
            `).join('')}
          </abacus-kanban-column>
        `).join('')}
      </div>
    `;
  }
}

customElements.define('abacus-kanban-board', AbacusKanbanBoard);
