import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authApi, tokens, connectWebSocket } from '../api';
import { requestSystemNotificationPermission, sendSystemNotification, registerWebPush } from '../utils/systemNotification';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [userRole, setUserRole] = useState(null);
  const [userFamilyId, setUserFamilyId] = useState(null);
  const [userFamilyIds, setUserFamilyIds] = useState([]);
  const [activeFamilyId, setActiveFamilyId] = useState(() => localStorage.getItem('sabji_active_family_id') || null);
  const [userDisplayName, setUserDisplayName] = useState('');
  const [loading, setLoading] = useState(true);
  const [notificationToast, setNotificationToast] = useState(null);

  const fetchProfile = useCallback(async () => {
    const token = tokens.getAccess();
    if (!token) {
      setCurrentUser(null);
      setUserRole(null);
      setUserFamilyId(null);
      setUserFamilyIds([]);
      setActiveFamilyId(null);
      setUserDisplayName('');
      setLoading(false);
      return;
    }

    try {
      const data = await authApi.getMe();
      setCurrentUser({ uid: data.id, ...data });
      setUserRole(data.role);

      const fids = data.family_ids || [];
      setUserFamilyIds(fids);

      // Determine active family id
      const storedActive = localStorage.getItem('sabji_active_family_id');
      let effectiveActive = null;
      if (data.role === 'Admin') {
        effectiveActive = storedActive || null;
      } else {
        if (storedActive && fids.includes(storedActive)) {
          effectiveActive = storedActive;
        } else if (fids.length > 0) {
          effectiveActive = fids[0];
        } else {
          effectiveActive = null;
        }
      }

      if (effectiveActive) {
        localStorage.setItem('sabji_active_family_id', effectiveActive);
      } else {
        localStorage.removeItem('sabji_active_family_id');
      }

      setActiveFamilyId(effectiveActive);
      setUserFamilyId(effectiveActive);
      setUserDisplayName(data.display_name || '');
    } catch (e) {
      console.error('Failed to load user profile:', e);
      tokens.clear();
      setCurrentUser(null);
      setUserRole(null);
      setUserFamilyId(null);
      setUserFamilyIds([]);
      setActiveFamilyId(null);
      setUserDisplayName('');
    } finally {
      setLoading(false);
    }
  }, []);

  const switchFamily = useCallback((familyId) => {
    const targetId = familyId || null;
    if (targetId) {
      localStorage.setItem('sabji_active_family_id', targetId);
    } else {
      localStorage.removeItem('sabji_active_family_id');
    }
    setActiveFamilyId(targetId);
    setUserFamilyId(targetId);
  }, []);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  // Request system notification permission and register background Web Push
  useEffect(() => {
    if (currentUser) {
      requestSystemNotificationPermission().then(() => {
        registerWebPush();
      });
    }
  }, [currentUser]);

  // Connect WebSocket for live system notifications
  useEffect(() => {
    if (!currentUser) return;

    const ws = connectWebSocket(activeFamilyId, (msg) => {
      const data = msg?.data || {};
      const currentUserId = currentUser?.id || currentUser?.uid;

      // Rule 1: When Hukum creates a list & sends order -> Sethji and Admin get system notification
      if (msg.event === 'order_created') {
        if (userRole === 'Admin' || userRole === 'Sethji') {
          const sender = data.createdByName || 'A family member';
          const itemsCount = data.itemCount ? ` (${data.itemCount} items)` : '';
          sendSystemNotification('New Order Received! 🛒', {
            body: `${sender} sent a new grocery list${itemsCount}.`,
            tag: `order-created-${data.orderId}`,
          });
        }
      }

      // Rule 2 & Rule 3: Order updated events
      if (msg.event === 'order_updated') {
        // Rule 2: When Hukum updates cart order after sending to Sethji -> Sethji and Admin get system notification
        if ((userRole === 'Admin' || userRole === 'Sethji') && data.updatedByRole === 'Hukum' && !data.isFinalized) {
          const sender = data.createdByName || data.updatedByName || 'Hukum';
          sendSystemNotification(`Cart Updated by ${sender} 📝`, {
            body: `The grocery list has been updated (${data.itemCount || 0} items).`,
            tag: `order-updated-${data.orderId}`,
          });
        }

        // Rule 3: When Sethji completes order with price -> Hukum gets "Cart items ready"
        if (userRole === 'Hukum' && (data.isFinalized || data.status === 'Archived')) {
          const isMyOrder = !data.createdBy || String(data.createdBy) === String(currentUserId);
          if (isMyOrder) {
            const priceText = data.totalExpense > 0 ? ` Total: ₹${data.totalExpense}` : '';
            sendSystemNotification('Cart Items Ready! 🎉', {
              body: `Sethji has completed your grocery order.${priceText}`,
              tag: `order-finalized-${data.orderId}`,
            });
          }
        }
      }

      // Rule 4: When custom item requested -> Admin and Sethji get system notification
      if (msg.event === 'custom_item_requested') {
        if (userRole === 'Admin' || userRole === 'Sethji') {
          const addedBy = data.requestedBy || 'User';
          sendSystemNotification('New Custom Item Added! 🥕', {
            body: `"${data.name}" was added by ${addedBy}.`,
            tag: `custom-item-${data.itemId}`,
          });
        }
      }
    });

    return () => {
      if (ws) ws.close();
    };
  }, [currentUser, activeFamilyId, userRole]);

  const login = async (username, password) => {
    await authApi.login(username, password);
    await fetchProfile();
  };

  const logout = () => {
    tokens.clear();
    localStorage.removeItem('sabji_active_family_id');
    setCurrentUser(null);
    setUserRole(null);
    setUserFamilyId(null);
    setUserFamilyIds([]);
    setActiveFamilyId(null);
    setUserDisplayName('');
  };

  const value = {
    currentUser,
    userRole,
    userFamilyId: activeFamilyId,
    activeFamilyId,
    userFamilyIds,
    switchFamily,
    userDisplayName,
    notificationToast,
    setNotificationToast,
    login,
    logout,
    refreshProfile: fetchProfile,
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
