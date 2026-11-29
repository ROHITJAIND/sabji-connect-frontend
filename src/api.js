/**
 * Sabji Connect API Client.
 * Connects the React frontend to the FastAPI + MongoDB backend.
 */

const RAW_API_URL = import.meta.env.VITE_API_URL || '';
const API_BASE = RAW_API_URL ? `${RAW_API_URL.replace(/\/+$/, '')}/api` : '/api';

export const tokens = {
  getAccess: () => localStorage.getItem('sc_access_token'),
  getRefresh: () => localStorage.getItem('sc_refresh_token'),
  set: (access, refresh) => {
    if (access) localStorage.setItem('sc_access_token', access);
    if (refresh) localStorage.setItem('sc_refresh_token', refresh);
  },
  clear: () => {
    localStorage.removeItem('sc_access_token');
    localStorage.removeItem('sc_refresh_token');
  },
};

export async function request(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  const token = tokens.getAccess();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let res = await fetch(url, { cache: 'no-store', ...options, headers });

  // Handle Token Expiry -> auto-refresh
  if (res.status === 401 && tokens.getRefresh()) {
    try {
      const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: tokens.getRefresh() }),
      });

      if (refreshRes.ok) {
        const data = await refreshRes.json();
        tokens.set(data.access_token, data.refresh_token);
        headers['Authorization'] = `Bearer ${data.access_token}`;
        res = await fetch(url, { ...options, headers });
      } else {
        tokens.clear();
        window.location.href = '/login';
        throw new Error('Session expired');
      }
    } catch {
      tokens.clear();
      window.location.href = '/login';
      throw new Error('Session expired');
    }
  }

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.message || errorData.detail || `Request failed with status ${res.status}`;
    throw new Error(message);
  }

  // If 204 No Content
  if (res.status === 204) return null;
  return res.json();
}

// ── Auth Endpoints ──────────────────────────────────────────
export const authApi = {
  login: async (username, password) => {
    const data = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    tokens.set(data.access_token, data.refresh_token);
    return data;
  },
  getMe: () => request('/auth/me'),
  updateMe: (data) => request('/auth/me', { method: 'PATCH', body: JSON.stringify(data) }),
  adminCreateUser: (userData) => request('/auth/users', { method: 'POST', body: JSON.stringify(userData) }),
  adminListUsers: (unassignedOnly = false) => request(`/auth/users?unassigned_only=${unassignedOnly}`),
  adminUpdateUser: (userId, data) => request(`/auth/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  adminDeleteUser: (userId) => request(`/auth/users/${userId}`, {
    method: 'DELETE',
  }),
};

// ── Catalog Endpoints ───────────────────────────────────────
export const catalogApi = {
  list: (category, search) => {
    const params = new URLSearchParams();
    if (category && category !== 'All') params.append('category', category);
    if (search) params.append('search', search);
    const qs = params.toString();
    return request(`/catalog/${qs ? `?${qs}` : ''}`);
  },
  add: (item) => request('/catalog/', { method: 'POST', body: JSON.stringify(item) }),
  update: (id, item) => request(`/catalog/${id}`, { method: 'PATCH', body: JSON.stringify(item) }),
  delete: (id) => request(`/catalog/${id}`, { method: 'DELETE' }),
  uploadImage: (file, folder = 'catalog') => {
    const formData = new FormData();
    formData.append('file', file);
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
    return request(`/catalog/upload-image${qs}`, {
      method: 'POST',
      body: formData,
    });
  },
};

// ── Orders Endpoints ────────────────────────────────────────
export const ordersApi = {
  list: () => request('/orders/'),
  get: (id) => request(`/orders/${id}`),
  create: (data) => request('/orders/', {
    method: 'POST',
    body: JSON.stringify(typeof data === 'string' ? { order_date: data } : data),
  }),
  update: (id, data) => request(`/orders/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id) => request(`/orders/${id}`, { method: 'DELETE' }),
};

// ── Families Endpoints ──────────────────────────────────────
export const familiesApi = {
  list: () => request('/families/'),
  create: (name) => request('/families/', { method: 'POST', body: JSON.stringify({ name }) }),
  get: (id) => request(`/families/${id}`),
  update: (id, name) => request(`/families/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  }),
  getMembers: (familyId) => request(`/families/${familyId}/members`),
  addMember: (familyId, userId) => request(`/families/${familyId}/members`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId }),
  }),
  removeMember: (familyId, userId) => request(`/families/${familyId}/members/${userId}`, {
    method: 'DELETE',
  }),
  delete: (id) => request(`/families/${id}`, { method: 'DELETE' }),
};

// ── Requested Items Endpoints ───────────────────────────────
export const requestedItemsApi = {
  list: () => request('/requested-items/'),
  request: (name) => request('/requested-items/', { method: 'POST', body: JSON.stringify({ name }) }),
  approve: (id, category = 'Vegetables', allowedUnits = ['pieces']) => request(`/requested-items/${id}/approve`, {
    method: 'PATCH',
    body: JSON.stringify({ category, allowed_units: allowedUnits }),
  }),
  reject: (id) => request(`/requested-items/${id}/reject`, { method: 'PATCH' }),
};

// ── WebSocket Helper for Live Sync ───────────────────────────
export function connectWebSocket(familyId, onMessage) {
  const token = tokens.getAccess();
  if (!token) return null;

  let wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  let wsHost = window.location.host;
  let wsPath = '/api/ws';

  if (RAW_API_URL) {
    try {
      const parsed = new URL(RAW_API_URL, window.location.href);
      wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      wsHost = parsed.host;
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      wsPath = `${cleanPath}/api/ws`;
    } catch {}
  }

  let ws = null;
  let isClosedManually = false;
  let reconnectTimer = null;

  const connect = () => {
    if (isClosedManually) return;
    const currentToken = tokens.getAccess();
    if (!currentToken) return;

    try {
      const wsUrl = `${wsProtocol}//${wsHost}${wsPath}?token=${currentToken}&family_id=${familyId || ''}`;
      ws = new WebSocket(wsUrl);

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (onMessage) onMessage(data);
        } catch {}
      };

      ws.onerror = () => {
        // Suppress uncaught error, onclose handles reconnect
      };

      ws.onclose = (event) => {
        if (isClosedManually || event.code === 1000 || event.code === 4001 || event.code === 4003) {
          return;
        }
        // Auto-reconnect after 3 seconds
        reconnectTimer = setTimeout(() => {
          connect();
        }, 3000);
      };
    } catch {
      reconnectTimer = setTimeout(() => {
        connect();
      }, 3000);
    }
  };

  connect();

  return {
    close: () => {
      isClosedManually = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.close(1000, 'Unmounted'); } catch {}
        } else if (ws.readyState === WebSocket.CONNECTING) {
          // If still in handshake, gracefully close once opened to prevent aborted connection console errors
          ws.onopen = () => {
            try { ws.close(1000, 'Unmounted'); } catch {}
          };
          ws.onerror = () => {};
        }
      }
    },
  };
}
