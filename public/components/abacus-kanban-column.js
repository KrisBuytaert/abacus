import { AbacusElement } from './base.js';

class AbacusKanbanColumn extends AbacusElement {
  static get observedAttributes() {
    return ['status', 'count', 'waiting-count', 'idle-count', 'collapsible', 'collapsed'];
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (this.shadowRoot) this.render();
  }

  _formatStatus(status) {
    const statusMap = {
      'open': 'Open',
      'in_progress': 'In Progress',
      'blocked': 'Blocked',
      'deferred': 'Deferred',
      'closed': 'Closed'
    };
    return statusMap[status] || status;
  }

  render() {
    const status = this.getAttribute('status') || 'open';
    const count = this.getAttribute('count') || '0';
    const waitingCount = parseInt(this.getAttribute('waiting-count') || '0');
    const idleCount = parseInt(this.getAttribute('idle-count') || '0');
    const collapsible = this.hasAttribute('collapsible');
    const collapsed = collapsible && this.hasAttribute('collapsed');
    
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: flex;
          flex-direction: column;
          background-color: var(--color-bg-secondary);
          border-radius: var(--radius-lg);
          max-height: calc(100vh - 180px);
          min-width: 0; /* Prevent content from expanding grid cell */
          overflow: hidden; /* Contain any overflowing content */
        }
        .column-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: var(--spacing-md);
          border-bottom: 1px solid var(--color-border);
        }
        .column-header h3 {
          font-size: 0.875rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--color-text-secondary);
          margin: 0;
        }
        .column-header--toggle {
          cursor: pointer;
          user-select: none;
        }
        .column-header--toggle:hover h3 {
          color: var(--color-text-primary);
        }
        .toggle-icon {
          font-size: 0.75rem;
          margin-right: var(--spacing-xs);
        }
        .column-header {
          flex-wrap: wrap;
          row-gap: 0.125rem;
        }
        .column-header h3 {
          white-space: nowrap;
        }
        .waiting-count {
          flex-basis: 100%;
          font-size: 0.6875rem;
          color: var(--color-text-muted);
        }
        /* Collapsed: narrow vertical strip */
        :host([collapsed]) .column-header {
          flex-direction: column;
          justify-content: flex-start;
          gap: var(--spacing-sm);
          height: 100%;
          border-bottom: none;
          padding: var(--spacing-md) var(--spacing-xs);
        }
        :host([collapsed]) .column-header h3 {
          writing-mode: vertical-rl;
        }
        :host([collapsed]) .column-cards {
          display: none;
        }
        .bead-count {
          background-color: var(--color-bg-tertiary);
          color: var(--color-text-secondary);
          font-size: 0.75rem;
          font-weight: 600;
          padding: 0.125rem 0.5rem;
          border-radius: 9999px;
          min-width: 1.5rem;
          text-align: center;
        }
        .column-cards {
          flex: 1;
          overflow-y: auto;
          padding: var(--spacing-sm);
        }
        .empty-state {
          padding: var(--spacing-lg);
          text-align: center;
          color: var(--color-text-muted);
          font-size: 0.875rem;
        }
        ::slotted(abacus-bead-card) {
          margin-bottom: var(--spacing-sm);
        }
      </style>
      <div class="column-header${collapsible ? ' column-header--toggle' : ''}"
           ${collapsible ? `role="button" tabindex="0" aria-expanded="${!collapsed}"` : ''}>
        <h3>${collapsible ? `<span class="toggle-icon">${collapsed ? '▸' : '▾'}</span>` : ''}${this._formatStatus(status)}</h3>
        <span class="bead-count">${count}</span>
        ${(waitingCount > 0 || idleCount > 0) && !collapsed ? `
          <span class="waiting-count" title="Only active beads count as WIP: idle = no update in 3+ days, waiting = parked on a third party">
            ${count - waitingCount - idleCount} active${idleCount ? ` · ${idleCount} idle` : ''}${waitingCount ? ` · ${waitingCount} waiting` : ''}
          </span>
        ` : ''}
      </div>
      <div class="column-cards">
        <slot></slot>
      </div>
    `;
    
    if (collapsible) {
      const header = this.shadowRoot.querySelector('.column-header');
      const toggle = () => this.emit('column-toggle', { status });
      header.addEventListener('click', toggle);
      header.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    }

    // Check for empty state after slot assignment
    requestAnimationFrame(() => {
      const slot = this.shadowRoot?.querySelector('slot');
      if (!slot) return; // Guard against re-renders that replaced the DOM
      
      const assignedNodes = slot.assignedNodes().filter(n => n.nodeType === Node.ELEMENT_NODE);
      if (assignedNodes.length === 0 && count === '0') {
        const columnCards = this.shadowRoot?.querySelector('.column-cards');
        if (columnCards) {
          columnCards.innerHTML = `<div class="empty-state">No items</div>`;
        }
      }
    });
  }
}

customElements.define('abacus-kanban-column', AbacusKanbanColumn);
