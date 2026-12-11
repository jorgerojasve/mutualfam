import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Alert, Modal, TextInput, Image, ScrollView, Linking, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { loansApi, authApi, baseURL } from '../api/client';
import ScreenTitle from '../components/ScreenTitle';
import PaymentConfigModal from '../components/PaymentConfigModal';
import BankTransferCard from '../components/BankTransferCard';
import { OrgContext } from '../context/OrgContext';
import { subscribeRealtime } from '../utils/realtime';
import { getErrorMessage, isNetworkError } from '../utils/errors';
import { VENEZUELAN_BANKS, getBankLabel } from '../utils/banks';
import { formatVE, parseVEAmount } from '../utils/currency';
import { formatLocalDate, parseLocalDate } from '../utils/dates';
import theme from '../utils/theme';
import { OfflineEmptyState, OfflineNotice } from '../components/OfflineNotice';
import CashDeliveryCard from '../components/CashDeliveryCard';
import CashPayrollInput from '../components/CashPayrollInput';
import {
  getPersistedPaymentConfig,
  setPersistedPaymentConfig,
  loadUserPaymentConfig,
  hasConfiguredPaymentMethods as checkHasConfiguredPaymentMethods,
  getAvailablePaymentMethods,
  formatCashPaymentSummary,
} from '../utils/paymentConfig';

const AVAILABLE_PAYMENT_METHODS = ["Pago Móvil", /* "Zelle", */ "Efectivo USD", "Efectivo Bolívares", "Transferencia Bancaria", "Binance"];

const isContribInCashUsd = (contrib, loan) => {
  if (!contrib) return false;
  const pm = String(contrib.payment_method || '').toLowerCase().trim();
  if (pm === 'efectivo usd' || pm === 'efectivo_usd' || pm === 'efectivo' || pm.includes('efectivo')) {
    return true;
  }
  if (loan?.accepted_payment_methods && Array.isArray(loan.accepted_payment_methods)) {
    const methods = loan.accepted_payment_methods;
    if (methods.includes('Efectivo USD') && !methods.includes('Pago Móvil') && !methods.includes('Transferencia Bancaria')) {
      return true;
    }
  }
  return false;
};

export default function LoansScreen({ navigation, route }) {
  const [loans, setLoans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [highlightedLoanId, setHighlightedLoanId] = useState(null);
  const loansListRef = React.useRef(null);
  const lastHandledNotifTsRef = React.useRef(null);
  const [user, setUser] = useState(null);
  const { activeOrg, loading: orgLoading, isOffline, setIsOffline, retryConnection } = React.useContext(OrgContext);
  const [connectionError, setConnectionError] = useState(false);
  const [retryingLoans, setRetryingLoans] = useState(false);
  
  const serverUrl = baseURL.replace('/api/v1', '');
  
  // Crear préstamo
  const [showModal, setShowModal] = useState(false);
  const [amount, setAmount] = useState('');
  const [loanCurrency, setLoanCurrency] = useState('USD'); // 'USD' | 'VES' (Opción A Optimizada)
  const [motive, setMotive] = useState('');
  const [estimatedDate, setEstimatedDate] = useState('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [dateObj, setDateObj] = useState(new Date());
  const [acceptedMethods, setAcceptedMethods] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [filter, setFilter] = useState('active');

  // Cargar preferencia de moneda guardada en el dispositivo
  useEffect(() => {
    AsyncStorage.getItem('loan_currency_pref')
      .then(pref => {
        if (pref === 'USD' || pref === 'VES') {
          setLoanCurrency(pref);
        }
      })
      .catch(() => {});
  }, []);

  // Navegación directa desde notificación push al préstamo específico
  useEffect(() => {
    const focusId = route?.params?.focusEntityId;
    const notifTs = route?.params?._notifTs;
    if (!focusId || !loans.length) return;
    if (notifTs && lastHandledNotifTsRef.current === notifTs) return;

    const target = loans.find((l) => String(l.id) === String(focusId));
    if (!target) return;

    if (notifTs) lastHandledNotifTsRef.current = notifTs;
    const targetFilter = ['repaid', 'cancelled'].includes(target.status) ? 'history' : 'active';
    setFilter(targetFilter);
    setHighlightedLoanId(target.id);

    const filteredList = loans.filter((l) =>
      targetFilter === 'active'
        ? ['pending', 'partial', 'funded'].includes(l.status)
        : ['repaid', 'cancelled'].includes(l.status)
    );
    const idx = filteredList.findIndex((l) => String(l.id) === String(target.id));
    if (idx >= 0) {
      setTimeout(() => {
        try {
          loansListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.1 });
        } catch (_) {}
      }, 280);
    }

    const clearTimer = setTimeout(() => setHighlightedLoanId(null), 7000);
    return () => clearTimeout(clearTimer);
  }, [route?.params?.focusEntityId, route?.params?._notifTs, loans]);

  // Prometer aporte
  const [showPledgeModal, setShowPledgeModal] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [pledgeAmount, setPledgeAmount] = useState('');
  const [pledging, setPledging] = useState(false);

  // Notificar pago
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [selectedContrib, setSelectedContrib] = useState(null);
  const [notifyMethod, setNotifyMethod] = useState('');
  const [receiptUri, setReceiptUri] = useState(null);
  const [referenceText, setReferenceText] = useState('');
  const [cashPayroll, setCashPayroll] = useState({});
  const [cashSerials, setCashSerials] = useState('');
  const [cashDeliveryNote, setCashDeliveryNote] = useState('');
  const [notifying, setNotifying] = useState(false);

  // Devolver dinero
  const [showRepayModal, setShowRepayModal] = useState(false);
  const [repayAmount, setRepayAmount] = useState('');
  const [repaying, setRepaying] = useState(false);

  // Rechazar aporte o devolución
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectType, setRejectType] = useState('contribution'); // 'contribution' | 'repayment'
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  // Configurar Métodos de Pago
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState({});
  const [paymentConfigLoaded, setPaymentConfigLoaded] = useState(false);
  const [banks, setBanks] = useState(VENEZUELAN_BANKS);
  const [copiedField, setCopiedField] = useState(null);
  const [bcvRate, setBcvRate] = useState(null);
  const [bcvDate, setBcvDate] = useState(null);
  const [isBcvOutdated, setIsBcvOutdated] = useState(false);
  const [manualBcvRate, setManualBcvRate] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  // Cargar métodos de pago guardados en persistencia inmediatamente al montar
  useEffect(() => {
    getPersistedPaymentConfig().then((cached) => {
      if (cached && Object.keys(cached).length > 0) {
        setPaymentConfig(cached);
      }
      setPaymentConfigLoaded(true);
    });
  }, []);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardVisible(true)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardVisible(false)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Visor de Comprobantes de Pago
  const [receiptViewerVisible, setReceiptViewerVisible] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState(false);

  const fetchConfig = async () => {
    try {
      const data = await loansApi.getAppConfig();
      setBcvRate(data.bcv_rate);
      setBcvDate(data.bcv_date);
      setIsBcvOutdated(data.is_bcv_outdated);
      if (data.banks && Array.isArray(data.banks) && data.banks.length > 0) {
        setBanks(data.banks);
      } else {
        // Fallback endpoint directo de bancos
        try {
          const banksData = await loansApi.getBanks();
          if (Array.isArray(banksData) && banksData.length > 0) {
            setBanks(banksData);
          }
        } catch {
          // Usa VENEZUELAN_BANKS por defecto
        }
      }
    } catch (e) {
      console.warn("Could not fetch config", e);
    }
  };

  const fetchUser = async () => {
    try {
      const userData = await authApi.me();
      setUser(userData);
    } catch (e) {
      console.warn("Could not fetch user", e);
    }
  };

  const fetchPaymentConfig = async () => {
    try {
      const config = await loadUserPaymentConfig(paymentConfig);
      if (config && Object.keys(config).length > 0) {
        setPaymentConfig(config);
      }
      setPaymentConfigLoaded(true);
      return config;
    } catch (e) {
      console.warn("Could not fetch payment methods", e);
      return paymentConfig || {};
    }
  };

  const hasConfiguredPaymentMethods = (config = paymentConfig) => {
    return checkHasConfiguredPaymentMethods(config);
  };

  const openReceiptViewer = (receiptUrl, title = 'Comprobante de Pago', extraInfo = {}) => {
    if (!receiptUrl) return;
    let fullUrl = receiptUrl;
    if (!receiptUrl.startsWith('http://') && !receiptUrl.startsWith('https://')) {
      const cleanPath = receiptUrl.startsWith('/') ? receiptUrl : `/${receiptUrl}`;
      fullUrl = `${serverUrl}${cleanPath}`;
    }
    setSelectedReceipt({
      url: fullUrl,
      title: title,
      method: extraInfo.method,
      reference: extraInfo.reference,
      amount: extraInfo.amount,
    });
    setImageLoading(true);
    setImageError(false);
    setReceiptViewerVisible(true);
  };

  const handlePressCreateLoan = async () => {
    if (!isOffline && activeOrg?.role === 'founder' && activeOrg?.members_count === 1) {
      Alert.alert(
        "Invitaciones Requeridas",
        "Tu mutual aún no tiene otros miembros familiares. Debes invitar a tus familiares antes de solicitar un préstamo.",
        [
          { text: "Invitar Familiares", onPress: () => navigation.navigate('Familia') },
          { text: "Cancelar", style: "cancel" }
        ]
      );
      return;
    }
    const latestConfig = await fetchPaymentConfig();
    if (!hasConfiguredPaymentMethods(latestConfig)) {
      Alert.alert(
        "Datos de Pago Requeridos",
        "No has cargado tus datos de pago. Debes cargar por lo menos un dato de pago antes de solicitar un préstamo.",
        [
          { text: "Cargar Datos de Pago", onPress: handleOpenConfig },
          { text: "Cancelar", style: "cancel" }
        ]
      );
      return;
    }
    const userAvail = getAvailablePaymentMethods(latestConfig);
    const bsMethods = userAvail.filter(m => m === 'Pago Móvil' || m === 'Transferencia Bancaria');
    const hasUsd = userAvail.includes('Efectivo USD');
    let initialAccepted = [];
    if (loanCurrency === 'VES') {
      initialAccepted = bsMethods;
    } else {
      initialAccepted = bsMethods.length > 0 ? bsMethods : (hasUsd ? ['Efectivo USD'] : []);
    }
    setAcceptedMethods(initialAccepted);
    setShowModal(true);
  };

  const handlePressPledge = async (item) => {
    const latestConfig = await fetchPaymentConfig();
    if (!hasConfiguredPaymentMethods(latestConfig)) {
      Alert.alert(
        "Datos de Pago Requeridos",
        "No has cargado tus datos de pago. Debes cargar por lo menos un dato de pago antes de aportar a un préstamo.",
        [
          { text: "Cargar Datos de Pago", onPress: handleOpenConfig },
          { text: "Cancelar", style: "cancel" }
        ]
      );
      return;
    }
    setSelectedLoan(item);
    setShowPledgeModal(true);
  };

  const handlePressNotify = async (c, loanItem) => {
    const latestConfig = await fetchPaymentConfig();
    if (!hasConfiguredPaymentMethods(latestConfig)) {
      Alert.alert(
        "Datos de Pago Requeridos",
        "No has cargado tus datos de pago. Debes cargar por lo menos un dato de pago antes de notificar pagos.",
        [
          { text: "Cargar Datos de Pago", onPress: handleOpenConfig },
          { text: "Cancelar", style: "cancel" }
        ]
      );
      return;
    }
    setSelectedContrib(c);
    setSelectedLoan(loanItem);
    setNotifyMethod('');
    setCashPayroll({});
    setCashSerials('');
    setCashDeliveryNote('');
    setShowNotifyModal(true);
  };

  const handlePressRepay = async (c, loanItem) => {
    const latestConfig = await fetchPaymentConfig();
    if (!hasConfiguredPaymentMethods(latestConfig)) {
      Alert.alert(
        "Datos de Pago Requeridos",
        "No has cargado tus datos de pago. Debes cargar por lo menos un dato de pago antes de devolver un préstamo.",
        [
          { text: "Cargar Datos de Pago", onPress: handleOpenConfig },
          { text: "Cancelar", style: "cancel" }
        ]
      );
      return;
    }
    const totalRepaid = (c.repayments || []).reduce(
      (sum, r) => sum + (parseFloat(r.amount_usd) || 0),
      0
    );
    const remaining = Math.max(0, +(c.amount_usd - totalRepaid).toFixed(2));
    setSelectedContrib(c);
    setSelectedLoan(loanItem);
    
    // Regla: Las devoluciones de dólares en efectivo deben ser en dólares en efectivo
    const isCashOriginal = isContribInCashUsd(c, loanItem);
    if (isCashOriginal) {
      setNotifyMethod('Efectivo USD');
    } else {
      let defaultBsMethod = 'Pago Móvil';
      if (c.funder_payment_methods_json) {
        try {
          const methods = Object.keys(JSON.parse(c.funder_payment_methods_json));
          if (methods.includes('Pago Móvil')) defaultBsMethod = 'Pago Móvil';
          else if (methods.includes('Transferencia Bancaria')) defaultBsMethod = 'Transferencia Bancaria';
        } catch (_) {}
      }
      setNotifyMethod(defaultBsMethod);
    }

    setCashPayroll({});
    setCashSerials('');
    setCashDeliveryNote('');
    setRepayAmount(remaining > 0 ? remaining.toString() : c.amount_usd.toString());
    setShowRepayModal(true);
  };

  const effectiveBcvRate = manualBcvRate ? parseFloat(manualBcvRate.replace(',', '.')) : bcvRate;

  const handleToggleCurrency = async (newCurr) => {
    if (newCurr === loanCurrency) return;
    const parsed = parseVEAmount(amount);
    if (parsed !== null && !isNaN(parsed) && parsed > 0 && effectiveBcvRate && effectiveBcvRate > 0) {
      if (newCurr === 'VES') {
        // Cambiar de USD a VES
        const calculatedBs = parsed * effectiveBcvRate;
        setAmount(formatVE(calculatedBs));
      } else {
        // Cambiar de VES a USD
        const calculatedUsd = parsed / effectiveBcvRate;
        setAmount(formatVE(calculatedUsd));
      }
    }
    if (newCurr === 'VES') {
      const available = getAvailablePaymentMethods(paymentConfig);
      const bsMethods = available.filter(m => m === 'Pago Móvil' || m === 'Transferencia Bancaria');
      setAcceptedMethods(prev => {
        if (prev.includes('Efectivo USD')) {
          return bsMethods.length > 0 ? bsMethods : [];
        }
        return prev;
      });
    }
    setLoanCurrency(newCurr);
    try {
      await AsyncStorage.setItem('loan_currency_pref', newCurr);
    } catch (e) {
      console.warn("Could not save currency preference", e);
    }
  };

  const handleAmountBlur = () => {
    const parsed = parseVEAmount(amount);
    if (parsed !== null && !isNaN(parsed) && parsed > 0) {
      setAmount(formatVE(parsed));
    }
  };

  const parsedLoanAmount = parseVEAmount(amount);
  const countervalueBs = (loanCurrency === 'USD' && parsedLoanAmount !== null && effectiveBcvRate && effectiveBcvRate > 0)
    ? parsedLoanAmount * effectiveBcvRate
    : null;
  const countervalueUsd = (loanCurrency === 'VES' && parsedLoanAmount !== null && effectiveBcvRate && effectiveBcvRate > 0)
    ? parsedLoanAmount / effectiveBcvRate
    : null;

  const loadCachedLoans = async (orgId) => {
    if (!orgId) return;
    try {
      const cached = await AsyncStorage.getItem(`cached_loans_${orgId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLoans(parsed);
        }
      }
    } catch (_) {}
  };

  const fetchLoans = async () => {
    if (loans.length === 0) setLoading(true);
    setConnectionError(false);
    if (activeOrg?.id && loans.length === 0) {
      await loadCachedLoans(activeOrg.id);
    }
    try {
      const data = await loansApi.getLoans();
      if (Array.isArray(data)) {
        setLoans(data);
        if (activeOrg?.id) {
          AsyncStorage.setItem(`cached_loans_${activeOrg.id}`, JSON.stringify(data)).catch(() => {});
        }
      }
      if (setIsOffline) setIsOffline(false);
    } catch (error) {
      setConnectionError(true);
      if (isNetworkError(error) && setIsOffline) setIsOffline(true);
      if (activeOrg?.id) {
        await loadCachedLoans(activeOrg.id);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRetryLoans = async () => {
    setRetryingLoans(true);
    try {
      await fetchLoans();
      if (retryConnection) await retryConnection();
    } finally {
      setRetryingLoans(false);
    }
  };

  useEffect(() => {
    fetchPaymentConfig();
    if (activeOrg?.id) {
      loadCachedLoans(activeOrg.id);
      fetchLoans();
    } else if (!orgLoading) {
      setLoading(false);
    }
  }, [activeOrg?.id, orgLoading]);

  useFocusEffect(
    useCallback(() => {
      fetchConfig();
      fetchUser();
      fetchPaymentConfig();
      if (activeOrg?.id) {
        loadCachedLoans(activeOrg.id);
        fetchLoans();
      } else if (!orgLoading) {
        setLoading(false);
      }
    }, [activeOrg?.id, orgLoading])
  );

  // Actualización en tiempo real vía WebSocket (refresco silencioso, sin spinner)
  useEffect(() => {
    if (!activeOrg?.id) return;
    const refresh = async () => {
      try {
        setLoans(await loansApi.getLoans());
      } catch (e) {
        console.warn('[RT] no se pudo refrescar préstamos', e?.message);
      }
    };
    const unsubs = [
      subscribeRealtime('LOANS_CHANGED', refresh),
      subscribeRealtime('RECONNECTED', refresh),
    ];
    return () => unsubs.forEach((u) => u());
  }, [activeOrg?.id]);

  const handleOpenConfig = () => {
    setShowConfigModal(true);
  };

  const toggleMethod = (method) => {
    const isAvail = getAvailablePaymentMethods(paymentConfig).includes(method);
    if (!isAvail) {
      Alert.alert(
        'Método no configurado',
        `No has registrado tus datos para ${method}. ¿Deseas configurarlos ahora?`,
        [
          { text: 'Configurar', onPress: handleOpenConfig },
          { text: 'Cancelar', style: 'cancel' },
        ]
      );
      return;
    }
    const isCashUsd = method === 'Efectivo USD';
    const isBs = method === 'Pago Móvil' || method === 'Transferencia Bancaria';

    setAcceptedMethods(prev => {
      const isCurrentlySelected = prev.includes(method);
      if (isCurrentlySelected) {
        return prev.filter(m => m !== method);
      } else {
        if (isCashUsd) {
          // Si se selecciona efectivo en dólares debe deseleccionarse pago móvil y transferencia
          return ['Efectivo USD'];
        } else if (isBs) {
          // Si se selecciona pago móvil o transferencia debe deseleccionarse efectivo dólares
          return [...prev.filter(m => m !== 'Efectivo USD'), method];
        } else {
          return [...prev, method];
        }
      }
    });
  };

  const handleCreateRequest = async () => {
    if (!amount || !motive || !estimatedDate) {
      Alert.alert('Error', 'Por favor llena todos los campos');
      return;
    }
    if (acceptedMethods.length === 0) {
      Alert.alert('Error', 'Debes aceptar al menos un método de pago');
      return;
    }
    const hasBs = acceptedMethods.includes('Pago Móvil') || acceptedMethods.includes('Transferencia Bancaria');
    const hasUsd = acceptedMethods.includes('Efectivo USD');
    if (hasBs && hasUsd) {
      Alert.alert('Error', 'La solicitud de préstamos no puede mezclar métodos de pago en bolívares con métodos de pago en dólares.');
      return;
    }
    
    setSubmitting(true);
    try {
      // Validar que los métodos aceptados estén configurados (con soporte de persistencia local)
      const userConfig = await fetchPaymentConfig();
      
      if (!hasConfiguredPaymentMethods(userConfig)) {
        Alert.alert(
          'Datos de Pago Requeridos',
          'Debes cargar por lo menos un dato de pago antes de solicitar un préstamo.',
          [
            { text: 'Cargar Datos de Pago', onPress: handleOpenConfig },
            { text: 'Cancelar', style: 'cancel' }
          ]
        );
        setSubmitting(false);
        return;
      }

      const missingMethods = acceptedMethods.filter(m => {
         if (m === 'Pago Móvil') {
            const pm = userConfig[m];
            return !pm || !pm.banco || !pm.telefono || !pm.cedula;
         }
         if (m === 'Transferencia Bancaria') {
            const tb = userConfig[m];
            return !tb || !tb.banco || !tb.numero_cuenta || String(tb.numero_cuenta).replace(/\D/g, '').length !== 20 || !tb.titular || !tb.cedula;
         }
         if (m === 'Efectivo USD') {
            const cash = userConfig[m];
            if (typeof cash === 'object' && cash !== null) {
              return !cash.telefono || (!cash.lugar && !cash.zona_entrega);
            }
            return !cash || cash.trim() === '';
         }
         return !userConfig[m] || userConfig[m].trim() === '';
      });
      
      if (missingMethods.length > 0) {
         Alert.alert(
           'Faltan Datos de Pago', 
           `Has seleccionado métodos de pago que no has configurado: ${missingMethods.join(', ')}.\nPor favor, ve a "⚙️ Datos" y complétalos primero.`
         );
         setSubmitting(false);
         return;
      }

      const parsedAmount = parseVEAmount(amount);
      if (parsedAmount === null || isNaN(parsedAmount) || parsedAmount <= 0) {
        Alert.alert('Error', 'El monto debe ser un número válido mayor a cero');
        setSubmitting(false);
        return;
      }

      let finalUsd = parsedAmount;
      if (loanCurrency === 'VES') {
        if (!effectiveBcvRate || effectiveBcvRate <= 0) {
          Alert.alert('Error', 'No se dispone de la tasa oficial del día para convertir el monto en bolívares a dólares.');
          setSubmitting(false);
          return;
        }
        finalUsd = parsedAmount / effectiveBcvRate;
      }

      const roundedUsd = Math.round(finalUsd * 100) / 100;
      if (roundedUsd <= 0) {
        Alert.alert('Error', 'El monto equivalente en dólares debe ser mayor a cero');
        setSubmitting(false);
        return;
      }

      await loansApi.createLoan({
        amount_usd: roundedUsd,
        motive: motive,
        estimated_repayment_date: estimatedDate || null,
        accepted_payment_methods: acceptedMethods
      });
      setShowModal(false);
      setAmount('');
      setMotive('');
      setEstimatedDate('');
      setAcceptedMethods([]);
      fetchLoans();
    } catch (error) {
      Alert.alert('Error', error.response?.data?.detail || error.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelLoan = (loanId) => {
    Alert.alert("Cancelar Solicitud", "¿Seguro que deseas cancelar esta solicitud?", [
      { text: "No", style: "cancel" },
      { text: "Sí, Cancelar", style: "destructive", onPress: async () => {
          try { await loansApi.cancelLoan(loanId); fetchLoans(); }
          catch (e) { Alert.alert('Error', 'No se pudo cancelar'); }
      }}
    ]);
  };

  const handlePledge = async () => {
    if (!hasConfiguredPaymentMethods()) {
      Alert.alert(
        'Datos de Pago Requeridos',
        'Debes cargar por lo menos un dato de pago antes de aportar.',
        [
          { text: 'Cargar Datos de Pago', onPress: () => { setShowPledgeModal(false); handleOpenConfig(); } },
          { text: 'Cancelar', style: 'cancel' }
        ]
      );
      return;
    }
    if (!pledgeAmount) {
      Alert.alert('Error', 'Por favor ingresa un monto'); return;
    }
    const parsedAmount = parseFloat(pledgeAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert('Error', 'El monto debe ser válido'); return;
    }

    const totalContributed = selectedLoan ? ((selectedLoan.amount_pledged || 0) + (selectedLoan.amount_paid || 0) + (selectedLoan.amount_verified || 0)) : 0;
    const remainingToFund = selectedLoan ? Math.max(0, selectedLoan.amount_usd - totalContributed) : 0;

    if (parsedAmount > remainingToFund + 0.01) {
      Alert.alert('Monto Excedido', `El monto máximo restante para fondear este préstamo es de $${remainingToFund.toFixed(2)}.`);
      return;
    }

    setPledging(true);
    try {
      await loansApi.contributeToLoan(selectedLoan.id, parsedAmount);
      setShowPledgeModal(false);
      setPledgeAmount('');
      setSelectedLoan(null);
      Alert.alert('¡Gracias!', 'Has prometido un aporte.');
      fetchLoans();
    } catch (error) {
      Alert.alert('Error', error.response?.data?.detail || error.message);
    } finally {
      setPledging(false);
    }
  };

  const handleNotify = async () => {
    if (!hasConfiguredPaymentMethods()) {
      Alert.alert(
        'Datos de Pago Requeridos',
        'Debes cargar por lo menos un dato de pago antes de notificar pagos.',
        [
          { text: 'Cargar Datos de Pago', onPress: () => { setShowNotifyModal(false); handleOpenConfig(); } },
          { text: 'Cancelar', style: 'cancel' }
        ]
      );
      return;
    }
    if (!notifyMethod) {
      Alert.alert('Error', 'Debes elegir el método de pago'); return;
    }
    setNotifying(true);
    try {
      let finalReceiptUrl = null;
      if (receiptUri) {
         const uploadRes = await loansApi.uploadFile(receiptUri);
         finalReceiptUrl = uploadRes.url;
      }
      let finalRef = referenceText.trim();
      if (notifyMethod === 'Efectivo USD') {
        const cashSummary = formatCashPaymentSummary(cashPayroll, cashSerials, cashDeliveryNote);
        finalRef = finalRef || cashSummary.fullNote;
      }
      await loansApi.notifyPayment(selectedContrib.id, {
        payment_method: notifyMethod,
        receipt_url: finalReceiptUrl,
        reference_text: finalRef || undefined
      });
      setShowNotifyModal(false);
      setNotifyMethod('');
      setReceiptUri(null);
      setReferenceText('');
      setCashPayroll({});
      setCashSerials('');
      setCashDeliveryNote('');
      setSelectedContrib(null);
      setSelectedLoan(null);
      Alert.alert('¡Notificado!', 'El pago ha sido notificado al receptor.');
      fetchLoans();
    } catch (error) {
      Alert.alert('Error', error.response?.data?.detail || error.message);
    } finally {
      setNotifying(false);
    }
  };

  const handleVerify = (contribId) => {
    Alert.alert("Validar Pago", "¿Confirmas que recibiste este pago?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Sí, Validar", onPress: async () => {
          try {
            await loansApi.verifyPayment(contribId);
            Alert.alert('Exito', 'Pago verificado correctamente.');
            fetchLoans();
          } catch (e) {
            Alert.alert('Error', getErrorMessage(e, 'No se pudo verificar el pago'));
          }
      }}
    ]);
  };

  const handleCancelContribution = (contribId) => {
    Alert.alert("Cancelar Aporte", "¿Estás seguro de que deseas cancelar tu promesa de aporte?", [
      { text: "No", style: "cancel" },
      { text: "Sí, cancelar", style: "destructive", onPress: async () => {
          try {
            await loansApi.cancelContribution(contribId);
            Alert.alert("Cancelado", "Tu aporte ha sido cancelado exitosamente.");
            fetchLoans();
          } catch (error) {
            Alert.alert('Error', getErrorMessage(error, 'No se pudo cancelar el aporte'));
          }
      }}
    ]);
  };

  const handleNotifyRepayment = async () => {
    if (!hasConfiguredPaymentMethods()) {
      Alert.alert(
        'Datos de Pago Requeridos',
        'Debes cargar por lo menos un dato de pago antes de devolver un préstamo.',
        [
          { text: 'Cargar Datos de Pago', onPress: () => { setShowRepayModal(false); handleOpenConfig(); } },
          { text: 'Cancelar', style: 'cancel' }
        ]
      );
      return;
    }
    if (!notifyMethod || !repayAmount) {
      Alert.alert('Error', 'Debes elegir el método de pago y el monto'); return;
    }
    const isCashOriginal = isContribInCashUsd(selectedContrib, selectedLoan);
    if (isCashOriginal && notifyMethod !== 'Efectivo USD') {
      Alert.alert('Devolución en Efectivo Requerida', 'Las devoluciones de aportes en dólares en efectivo deben ser en dólares en efectivo.');
      return;
    }
    if (!isCashOriginal && notifyMethod === 'Efectivo USD') {
      Alert.alert('Devolución en Bolívares Requerida', 'Las devoluciones de aportes en bolívares deben realizarse mediante Pago Móvil o Transferencia Bancaria.');
      return;
    }
    const parsedAmount = parseFloat(repayAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert('Error', 'Monto inválido'); return;
    }
    const totalRepaid = (selectedContrib?.repayments || [])
      .filter(r => r.status !== 'rejected')
      .reduce(
        (sum, r) => sum + (parseFloat(r.amount_usd) || 0),
        0
      );
    const remaining = Math.max(0, +((selectedContrib?.amount_usd || 0) - totalRepaid).toFixed(2));
    if (remaining > 0 && parsedAmount > (remaining + 0.05)) {
      Alert.alert(
        'Monto Excedido',
        `El monto a devolver ($${parsedAmount} USD) no puede exceder el saldo restante pendiente por devolver ($${remaining} USD).`
      );
      return;
    }
    setRepaying(true);
    try {
      let finalReceiptUrl = null;
      if (receiptUri) {
         const uploadRes = await loansApi.uploadFile(receiptUri);
         finalReceiptUrl = uploadRes.url;
      }
      let finalRef = referenceText.trim();
      if (notifyMethod === 'Efectivo USD') {
        const cashSummary = formatCashPaymentSummary(cashPayroll, cashSerials, cashDeliveryNote);
        finalRef = finalRef || cashSummary.fullNote;
      }
      await loansApi.notifyRepayment(selectedContrib.id, {
        amount_usd: parsedAmount,
        payment_method: notifyMethod,
        receipt_url: finalReceiptUrl,
        reference_text: finalRef || undefined
      });
      setShowRepayModal(false);
      setNotifyMethod('');
      setRepayAmount('');
      setReceiptUri(null);
      setReferenceText('');
      setCashPayroll({});
      setCashSerials('');
      setCashDeliveryNote('');
      setSelectedContrib(null);
      setSelectedLoan(null);
      Alert.alert('¡Notificado!', 'Tu devolución ha sido notificada al aportante.');
      fetchLoans();
    } catch (error) {
      Alert.alert('Error', getErrorMessage(error, 'No se pudo notificar la devolución'));
    } finally {
      setRepaying(false);
    }
  };

  const handleVerifyRepayment = (repayId) => {
    Alert.alert("Validar Devolución", "¿Confirmas que recibiste tu dinero de vuelta?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Sí, Validar", onPress: async () => {
          try {
            await loansApi.verifyRepayment(repayId);
            Alert.alert('Exito', 'Devolución verificada correctamente.');
            fetchLoans();
          } catch (e) {
            Alert.alert('Error', getErrorMessage(e, 'No se pudo verificar la devolución'));
          }
      }}
    ]);
  };

  const handlePressRejectContribution = (contrib) => {
    setRejectType('contribution');
    setRejectTarget(contrib);
    setRejectReason('');
    setShowRejectModal(true);
  };

  const handlePressRejectRepayment = (repay) => {
    setRejectType('repayment');
    setRejectTarget(repay);
    setRejectReason('');
    setShowRejectModal(true);
  };

  const handleConfirmReject = async () => {
    if (!rejectReason || !rejectReason.trim()) {
      Alert.alert('Campo Requerido', 'Debes ingresar el motivo por el cual rechazas este pago.');
      return;
    }
    setRejecting(true);
    try {
      if (rejectType === 'contribution') {
        await loansApi.rejectContributionPayment(rejectTarget.id, rejectReason.trim());
        Alert.alert('Pago Rechazado', 'El pago ha sido rechazado y notificado al aportante.');
      } else {
        await loansApi.rejectRepayment(rejectTarget.id, rejectReason.trim());
        Alert.alert('Devolución Rechazada', 'La devolución ha sido rechazada y notificada al prestatario.');
      }
      setShowRejectModal(false);
      setRejectTarget(null);
      setRejectReason('');
      fetchLoans();
    } catch (e) {
      Alert.alert('Error', getErrorMessage(e, 'No se pudo rechazar'));
    } finally {
      setRejecting(false);
    }
  };

  const pickImage = () => {
    Alert.alert(
      'Adjuntar Comprobante',
      '¿Cómo deseas agregar el comprobante?',
      [
        {
          text: '✂️ Galería (Recortar)',
          onPress: async () => {
            try {
              const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
              if (status !== 'granted') {
                Alert.alert('Permiso requerido', 'Se requiere acceso a la galería.');
                return;
              }
              const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ImagePicker.MediaTypeOptions.Images,
                allowsEditing: true,
                quality: 0.8,
              });
              if (!result.canceled && result.assets?.[0]?.uri) {
                setReceiptUri(result.assets[0].uri);
              }
            } catch (err) {
              console.warn('Error al abrir galería:', err);
            }
          },
        },
        {
          text: '🖼️ Galería (Original)',
          onPress: async () => {
            try {
              const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
              if (status !== 'granted') {
                Alert.alert('Permiso requerido', 'Se requiere acceso a la galería.');
                return;
              }
              const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ImagePicker.MediaTypeOptions.Images,
                allowsEditing: false,
                quality: 0.8,
              });
              if (!result.canceled && result.assets?.[0]?.uri) {
                setReceiptUri(result.assets[0].uri);
              }
            } catch (err) {
              console.warn('Error al abrir galería:', err);
            }
          },
        },
        {
          text: '📷 Tomar Foto',
          onPress: async () => {
            try {
              const { status } = await ImagePicker.requestCameraPermissionsAsync();
              if (status !== 'granted') {
                Alert.alert('Permiso requerido', 'Se requiere acceso a la cámara para tomar la foto.');
                return;
              }
              const result = await ImagePicker.launchCameraAsync({
                allowsEditing: false,
                quality: 0.8,
              });
              if (!result.canceled && result.assets?.[0]?.uri) {
                setReceiptUri(result.assets[0].uri);
              }
            } catch (err) {
              console.warn('Error al abrir cámara:', err);
            }
          },
        },
        { text: 'Cancelar', style: 'cancel' },
      ]
    );
  };

  const onDateChange = (event, selectedDate) => {
    setShowDatePicker(false);
    if (event?.type === 'dismissed') return;
    if (selectedDate && selectedDate instanceof Date && !isNaN(selectedDate.getTime())) {
      setDateObj(selectedDate);
      setEstimatedDate(formatLocalDate(selectedDate));
    }
  };

  const renderPaymentMethodBadge = (method) => {
    if (!method) return null;
    const m = String(method).trim();
    let iconName = 'card-outline';
    let label = m;
    let bg = 'rgba(148, 163, 184, 0.12)';
    let border = 'rgba(148, 163, 184, 0.3)';
    let textColor = '#cbd5e1';
    let iconColor = '#cbd5e1';
    let iconSize = 13;

    const lower = m.toLowerCase();
    if (lower.includes('pago móvil') || lower.includes('pago movil')) {
      iconName = 'phone-portrait-outline';
      label = 'Pago Móvil';
      bg = 'rgba(2, 132, 199, 0.14)';
      border = 'rgba(56, 189, 248, 0.35)';
      textColor = '#38bdf8';
      iconColor = '#38bdf8';
      iconSize = 13;
    } else if (lower.includes('transferencia')) {
      iconName = 'swap-horizontal';
      label = 'Transferencia';
      bg = 'rgba(99, 102, 241, 0.14)';
      border = 'rgba(129, 140, 248, 0.35)';
      textColor = '#a5b4fc';
      iconColor = '#a5b4fc';
      iconSize = 15;
    } else if (lower.includes('efectivo')) {
      iconName = 'cash-outline';
      label = 'Efectivo';
      bg = 'rgba(16, 185, 129, 0.14)';
      border = 'rgba(52, 211, 153, 0.35)';
      textColor = '#34d399';
      iconColor = '#34d399';
      iconSize = 13;
    } else if (lower.includes('propio') || lower.includes('gestor') || lower.includes('beneficiario')) {
      iconName = 'person-outline';
      label = 'Aporte Propio';
      bg = 'rgba(245, 158, 11, 0.14)';
      border = 'rgba(251, 191, 36, 0.35)';
      textColor = '#fbbf24';
      iconColor = '#fbbf24';
      iconSize = 13;
    }

    return (
      <View key={m} style={[styles.methodBadge, { backgroundColor: bg, borderColor: border }]}>
        <Ionicons name={iconName} size={iconSize} color={iconColor} style={styles.methodBadgeIcon} />
        <Text style={[styles.methodBadgeText, { color: textColor }]}>{label}</Text>
      </View>
    );
  };

  const renderLoanCard = ({ item }) => {
    const isMine = user && user.id === item.requester_id;
    const canRepay = isMine && (item.status === 'funded' || item.status === 'partial');
    
    const totalContributed = (item.amount_pledged || 0) + (item.amount_paid || 0) + (item.amount_verified || 0);
    const percentage = item.amount_usd > 0 ? Math.min(100, Math.round((totalContributed / item.amount_usd) * 100)) : 0;
    const isFullyFunded = item.status === 'funded' || percentage >= 100;

    let statusLabel = item.status;
    if (item.status === 'pending') statusLabel = 'Buscando fondeo';
    if (item.status === 'partial') statusLabel = `${percentage}% Fondeado`;
    if (item.status === 'funded') statusLabel = percentage < 100 ? `${percentage}% Fondeado` : '100% Fondeado';
    if (item.status === 'repaid') statusLabel = 'Saldado ✅';
    if (item.status === 'cancelled') statusLabel = 'Cancelado';
    
    const isHighlighted = highlightedLoanId !== null && String(highlightedLoanId) === String(item.id);
    
    return (
      <View style={[styles.card, isHighlighted && { borderColor: '#38bdf8', borderWidth: 2, backgroundColor: 'rgba(56, 189, 248, 0.08)' }]}>
        {isHighlighted && (
          <View style={{ alignSelf: 'flex-start', backgroundColor: 'rgba(56, 189, 248, 0.18)', borderColor: 'rgba(56, 189, 248, 0.45)', borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 8 }}>
            <Text style={{ color: '#38bdf8', fontSize: 11, fontWeight: '700' }}>🔔 Abierto desde notificación</Text>
          </View>
        )}
        <View style={styles.cardHeader}>
          <View style={[
            styles.badge, 
            isFullyFunded && {backgroundColor: 'rgba(34, 197, 94, 0.2)'},
            (!isFullyFunded && percentage > 0) && {backgroundColor: 'rgba(59, 130, 246, 0.2)'}
          ]}>
            <Text style={[
              styles.badgeText, 
              isFullyFunded && {color: '#4ade80'},
              (!isFullyFunded && percentage > 0) && {color: '#60a5fa'}
            ]}>
              {statusLabel}
            </Text>
          </View>
          <Text style={styles.amountText}>${item.amount_usd}</Text>
        </View>
        
        <Text style={styles.requesterName}>{item.requester_name}</Text>
        <Text style={styles.motiveText}>{item.motive}</Text>
        
        {item.estimated_repayment_date && (
          <Text style={styles.dateText}>
            📅 Lo paga el: {item.estimated_repayment_date}
          </Text>
        )}

        {item.accepted_payment_methods && item.accepted_payment_methods.length > 0 && (
          <View style={styles.acceptedMethodsWrap}>
            <Text style={styles.acceptedMethodsLabel}>Acepta:</Text>
            {item.accepted_payment_methods.map((method, idx) => (
              <React.Fragment key={idx}>
                {renderPaymentMethodBadge(method)}
              </React.Fragment>
            ))}
          </View>
        )}

        <View style={styles.progressContainer}>
          <Text style={styles.progressText}>📢 Prometido: ${item.amount_pledged}</Text>
          <Text style={styles.progressText}>💸 Pagado: ${item.amount_paid}</Text>
          <Text style={styles.progressText}>✅ Validado: ${item.amount_verified}</Text>
        </View>

        {item.contributions && item.contributions.length > 0 && (
          <View style={styles.contribsList}>
            <Text style={styles.contribsTitle}>Aportes en curso:</Text>
            {item.contributions.map(c => {
              // Paleta de color según estado del aporte
              const csMap = {
                pledged:       { bg: 'rgba(251, 146, 60, 0.10)', border: '#f97316', badgeBg: '#f97316', badgeText: '#fff', icon: '⏳', label: 'Pendiente de pago' },
                paid:          { bg: 'rgba(250, 204, 21, 0.10)', border: '#facc15', badgeBg: '#ca8a04', badgeText: '#fef08a', icon: '🕐', label: 'En validación' },
                verified:      { bg: 'rgba(59, 130, 246, 0.10)', border: '#3b82f6', badgeBg: '#1d4ed8', badgeText: '#bfdbfe', icon: '✅', label: 'Validado' },
                repay_notified:{ bg: 'rgba(168, 85, 247, 0.10)', border: '#a855f7', badgeBg: '#7e22ce', badgeText: '#e9d5ff', icon: '🔄', label: 'Devolución en revisión' },
                repaid:        { bg: 'rgba(16, 185, 129, 0.10)', border: '#10b981', badgeBg: '#047857', badgeText: '#a7f3d0', icon: '🎉', label: 'Devuelto' },
              };
              const cs = csMap[c.status] || { bg: 'rgba(100,116,139,0.08)', border: '#475569', badgeBg: '#334155', badgeText: '#94a3b8', icon: '📋', label: c.status };
              const totalRepaid = (c.repayments || []).reduce(
                (sum, r) => sum + (parseFloat(r.amount_usd) || 0),
                0
              );
              const remainingToRepay = Math.max(0, +(c.amount_usd - totalRepaid).toFixed(2));
              const hasRepayments = c.repayments && c.repayments.length > 0;
              const canRepayMore = isMine && (c.status === 'verified' || c.status === 'repay_notified') && remainingToRepay > 0;
              return (
                <View key={c.id} style={[styles.contribCard, { backgroundColor: cs.bg, borderLeftColor: cs.border }]}>
                  {/* Cabecera: nombre + monto + badge de estado */}
                  <View style={styles.contribCardHeader}>
                    <View style={styles.contribAvatarWrap}>
                      <View style={[styles.contribAvatar, { backgroundColor: cs.border + '33', borderColor: cs.border }]}>
                        <Text style={{ fontSize: 16, fontWeight: '700', color: cs.border }}>
                          {c.funder_name ? c.funder_name.trim()[0].toUpperCase() : '?'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.contribName}>{c.funder_name}</Text>
                        <Text style={styles.contribAmountLine}>${c.amount_usd} USD</Text>
                      </View>
                    </View>
                    <View style={[styles.contribStatusBadge, { backgroundColor: cs.badgeBg }]}>
                      <Text style={{ fontSize: 11 }}>{cs.icon}</Text>
                      <Text style={[styles.contribStatusBadgeText, { color: cs.badgeText }]}>{cs.label}</Text>
                    </View>
                  </View>

                  {/* Detalles de pago */}
                  {(c.payment_method || c.reference_text) && (
                    <View style={styles.contribMeta}>
                      {c.payment_method ? renderPaymentMethodBadge(c.payment_method) : null}
                      {c.reference_text ? (
                        <View style={styles.contribMetaRow}>
                          <Text style={styles.contribMetaIcon}>#</Text>
                          <Text style={styles.contribMetaText}>{c.reference_text}</Text>
                        </View>
                      ) : null}
                    </View>
                  )}

                  {/* Comprobante de aporte */}
                  {c.receipt_url ? (
                    <TouchableOpacity 
                      style={[styles.receiptLinkBtn, { borderColor: cs.border + '55', marginTop: 8 }]} 
                      onPress={() => openReceiptViewer(c.receipt_url, `Comprobante de Aporte - ${c.funder_name}`, {
                        method: c.payment_method,
                        reference: c.reference_text,
                        amount: `$${c.amount_usd}`
                      })}
                    >
                      <Text style={styles.receiptLinkText}>🧾 Ver comprobante de aporte</Text>
                    </TouchableOpacity>
                  ) : null}

                  {/* Devoluciones anidadas */}
                  {c.repayments && c.repayments.length > 0 && (
                    <View style={styles.repaymentsList}>
                      {c.repayments.map(r => {
                        const repayPending = r.status === 'paid';
                        const repayRejected = r.status === 'rejected';
                        const borderColor = repayRejected ? '#ef4444' : (repayPending ? '#eab308' : '#10b981');
                        return (
                          <View key={r.id} style={[styles.repaymentRow, { borderColor }]}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                              <Text style={{ fontSize: 13 }}>{repayRejected ? '❌' : (repayPending ? '⏳' : '✅')}</Text>
                              <Text style={[styles.repaymentAmount, { color: repayRejected ? '#f87171' : (repayPending ? '#facc15' : '#34d399') }]}>
                                Devolución ${r.amount_usd}
                              </Text>
                              <View style={[styles.repaymentBadge, {
                                backgroundColor: repayRejected ? 'rgba(239,68,68,0.2)' : (repayPending ? 'rgba(202,138,4,0.2)' : 'rgba(16,185,129,0.2)'),
                                borderColor: repayRejected ? '#ef4444' : (repayPending ? '#ca8a04' : '#059669')
                              }]}>
                                <Text style={{ fontSize: 10, fontWeight: '700', color: repayRejected ? '#fca5a5' : (repayPending ? '#fde047' : '#6ee7b7') }}>
                                  {repayRejected ? 'Rechazada' : (repayPending ? 'Por validar' : 'Validada')}
                                </Text>
                              </View>
                            </View>
                            {r.payment_method ? renderPaymentMethodBadge(r.payment_method) : null}
                            {r.reference_text ? (<Text style={styles.contribMetaText}># {r.reference_text}</Text>) : null}
                            {r.rejection_reason ? (
                              <Text style={{ fontSize: 11, color: '#f87171', marginTop: 4, fontStyle: 'italic' }}>
                                ⚠️ Motivo de rechazo: {r.rejection_reason}
                              </Text>
                            ) : null}
                            {r.receipt_url ? (
                              <TouchableOpacity 
                                style={styles.receiptLinkBtnSmall}
                                onPress={() => openReceiptViewer(r.receipt_url, 'Comprobante de Devolución', {
                                  method: r.payment_method,
                                  reference: r.reference_text,
                                  amount: `$${r.amount_usd}`
                                })}
                              >
                                <Text style={styles.receiptLinkTextSmall}>🧾 Ver comprobante</Text>
                              </TouchableOpacity>
                            ) : null}
                            {c.funder_id === user?.id && r.status === 'paid' && (
                              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                                <TouchableOpacity
                                  style={[styles.smallActionBtn, { backgroundColor: '#ef4444' }]}
                                  onPress={() => handlePressRejectRepayment(r)}
                                >
                                  <Text style={styles.smallActionText}>✕ Rechazar</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[styles.smallActionBtn, { backgroundColor: '#10b981' }]}
                                  onPress={() => handleVerifyRepayment(r.id)}
                                >
                                  <Text style={styles.smallActionText}>✔ Validar Devolución</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  )}

                  {c.rejection_reason && c.status === 'pledged' && (
                    <View style={{ backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: '#ef4444', borderRadius: 8, padding: 8, marginTop: 6 }}>
                      <Text style={{ color: '#f87171', fontSize: 11, fontWeight: '600' }}>
                        ⚠️ Pago anterior rechazado: {c.rejection_reason}
                      </Text>
                    </View>
                  )}

                  {hasRepayments && remainingToRepay > 0 && (
                    <View style={styles.remainingRepayBox}>
                      <Text style={styles.remainingRepayText}>
                        Saldo pendiente por devolver: <Text style={{ fontWeight: 'bold', color: '#facc15' }}>${remainingToRepay} USD</Text>
                      </Text>
                    </View>
                  )}

                  {/* Acciones */}
                  <View style={styles.contribActions}>
                    {c.funder_id === user?.id && c.status === 'pledged' && (
                      <>
                        <TouchableOpacity style={styles.contribActionDanger} onPress={() => handleCancelContribution(c.id)}>
                          <Text style={styles.contribActionDangerText}>Cancelar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.contribActionPrimary} onPress={() => handlePressNotify(c, item)}>
                          <Text style={styles.contribActionPrimaryText}>📤 Notificar Pago</Text>
                        </TouchableOpacity>
                      </>
                    )}
                    {isMine && c.status === 'pledged' && c.funder_id !== user?.id && (
                      <TouchableOpacity style={[styles.contribActionDanger, { backgroundColor: '#b91c1c' }]} onPress={() => handleCancelContribution(c.id)}>
                        <Text style={styles.contribActionDangerText}>Liberar Cupo</Text>
                      </TouchableOpacity>
                    )}
                    {isMine && c.status === 'paid' && (
                      <View style={{ flexDirection: 'row', gap: 8, flex: 1, justifyContent: 'flex-end' }}>
                        <TouchableOpacity style={[styles.contribActionDanger, { backgroundColor: '#ef4444' }]} onPress={() => handlePressRejectContribution(c)}>
                          <Text style={styles.contribActionDangerText}>✕ Rechazar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.contribActionPrimary, { backgroundColor: '#059669' }]} onPress={() => handleVerify(c.id)}>
                          <Text style={styles.contribActionPrimaryText}>✔ Validar Pago</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                    {canRepayMore && (
                      <TouchableOpacity
                        style={[styles.contribActionPrimary, { backgroundColor: hasRepayments ? '#d97706' : '#b45309' }]}
                        onPress={() => handlePressRepay(c, item)}
                      >
                        <Text style={styles.contribActionPrimaryText}>
                          {hasRepayments ? '➕ Devolver más' : '↩ Devolver'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}
        
        <View style={styles.cardFooter}>
          {isMine ? (
            <View style={{ gap: 10 }}>
              {item.status !== 'repaid' &&
                item.status !== 'cancelled' &&
                (item.amount_paid || 0) === 0 &&
                (item.amount_verified || 0) === 0 &&
                !(item.contributions || []).some(c => ['paid', 'verified', 'repay_notified', 'repaid'].includes(c.status)) && (
                <TouchableOpacity style={[styles.actionButton, styles.cancelButton]} onPress={() => handleCancelLoan(item.id)}>
                  <Text style={styles.cancelButtonText}>Cancelar Solicitud</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            (!isFullyFunded && item.status !== 'repaid' && item.status !== 'cancelled') && (
              <TouchableOpacity 
                style={styles.actionButton} 
                onPress={() => handlePressPledge(item)}
              >
                <Text style={styles.actionButtonText}>Prometer Aporte</Text>
              </TouchableOpacity>
            )
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <ScreenTitle 
          title="Préstamos" 
          right={
            <View style={{flexDirection: 'row', gap: 8, alignItems: 'center'}}>
              <TouchableOpacity 
                style={[styles.addButton, {backgroundColor: 'transparent', borderWidth: 1, borderColor: '#3b82f6', paddingVertical: 6, paddingHorizontal: 10}]} 
                onPress={handleOpenConfig}
              >
                <Text style={[styles.addButtonText, {color: '#3b82f6', fontSize: 13}]}>⚙️ Datos</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.addButton, {paddingVertical: 6, paddingHorizontal: 12}]} 
                onPress={handlePressCreateLoan}
              >
                <Text style={[styles.addButtonText, {fontSize: 13}]}>Pedir</Text>
              </TouchableOpacity>
            </View>
          }
        />
        {bcvRate ? (
          <View style={styles.bcvRateContainer}>
            <Text style={[styles.bcvRateText, isBcvOutdated && styles.bcvRateTextOutdated]}>
              🏦 Tasa BCV: {bcvRate} Bs/USD
            </Text>
            {isBcvOutdated ? (
              <View style={styles.bcvOutdatedBadge}>
                <Text style={styles.bcvOutdatedBadgeText}>⚠️ Desactualizada</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {!isOffline && !connectionError && paymentConfigLoaded && !hasConfiguredPaymentMethods() && (
        <TouchableOpacity 
          style={styles.missingPmBanner} 
          onPress={handleOpenConfig}
          activeOpacity={0.8}
        >
          <View style={styles.missingPmBannerIconBox}>
            <Text style={styles.missingPmBannerIcon}>💳</Text>
          </View>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={styles.missingPmBannerTitle}>Datos de pago pendientes</Text>
            <Text style={styles.missingPmBannerSubtitle}>
              Debes registrar al menos un método de pago antes de poder aportar o pedir prestado. Toca aquí para configurarlo.
            </Text>
          </View>
          <Text style={styles.missingPmBannerArrow}>›</Text>
        </TouchableOpacity>
      )}

      {!isOffline && activeOrg?.role === 'founder' && activeOrg?.members_count === 1 && (
        <TouchableOpacity 
          style={styles.missingPmBanner} 
          onPress={() => navigation.navigate('Familia')}
          activeOpacity={0.8}
        >
          <View style={styles.missingPmBannerIconBox}>
            <Text style={styles.missingPmBannerIcon}>👥</Text>
          </View>
          <View style={{ flex: 1, marginRight: 8 }}>
            <Text style={styles.missingPmBannerTitle}>Invitaciones pendientes</Text>
            <Text style={styles.missingPmBannerSubtitle}>
              Tu mutual aún no tiene otros miembros. Debes invitar a tus familiares antes de solicitar o aportar a préstamos. Toca aquí para invitar miembros.
            </Text>
          </View>
          <Text style={styles.missingPmBannerArrow}>›</Text>
        </TouchableOpacity>
      )}

      {(isOffline || connectionError) && loans.length > 0 ? (
        <OfflineNotice
          message="Sin conexión de red · Mostrando préstamos guardados"
          onRetry={handleRetryLoans}
          loading={retryingLoans}
        />
      ) : null}

      <View style={styles.tabsContainer}>
        <TouchableOpacity style={[styles.tab, filter === 'active' && styles.activeTab]} onPress={() => setFilter('active')}>
          <Text style={[styles.tabText, filter === 'active' && styles.activeTabText]}>Vigentes</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, filter === 'history' && styles.activeTab]} onPress={() => setFilter('history')}>
          <Text style={[styles.tabText, filter === 'history' && styles.activeTabText]}>Historial</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <ActivityIndicator size="large" color="#3b82f6" style={{ marginTop: 50 }} />
      ) : (
        <FlatList
          ref={loansListRef}
          onScrollToIndexFailed={(info) => {
            setTimeout(() => {
              loansListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
            }, 200);
          }}
          data={loans.filter(l => {
            if (filter === 'active') return ['pending', 'partial', 'funded'].includes(l.status);
            return ['repaid', 'cancelled'].includes(l.status);
          })}
          keyExtractor={item => item.id.toString()}
          renderItem={renderLoanCard}
          contentContainerStyle={{ padding: 15 }}
          ListEmptyComponent={
            (isOffline || connectionError) ? (
              <OfflineEmptyState
                title="Sin conexión de red"
                message="No se pudieron cargar los datos de la mutual ni los préstamos. Tus datos están seguros y no se han eliminado. Por favor, intenta de nuevo cuando tengas conexión."
                onRetry={handleRetryLoans}
                loading={retryingLoans}
              />
            ) : (
              <Text style={styles.emptyText}>
                {!activeOrg ? 'Selecciona una mutual arriba para ver los préstamos' : 'No hay préstamos para esta vista'}
              </Text>
            )
          }
        />
      )}

      {/* Modal para crear préstamo */}
      <Modal visible={showModal} animationType="slide" transparent={true} statusBarTranslucent={true} onRequestClose={() => setShowModal(false)}>
        <KeyboardAvoidingView 
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            <ScrollView 
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              contentContainerStyle={{ flexGrow: 1, paddingRight: 12, paddingBottom: keyboardVisible ? 35 : 15 }}
            >
              <Text style={styles.modalTitle}>Solicitar Préstamo</Text>
              
              <View style={styles.currencySelectorContainer}>
                {/* Selector Toggle [ $ USD | Bs. VES ] con memoria */}
                <Text style={styles.label}>Moneda del préstamo</Text>
                <View style={styles.toggleContainer}>
                  <TouchableOpacity 
                    style={[styles.toggleBtn, loanCurrency === 'USD' && [styles.toggleBtnActive, { backgroundColor: theme.accent }]]}
                    onPress={() => handleToggleCurrency('USD')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.toggleBtnText, loanCurrency === 'USD' && styles.toggleBtnTextActive]}>
                      $ USD (Dólares)
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity 
                    style={[styles.toggleBtn, loanCurrency === 'VES' && [styles.toggleBtnActive, { backgroundColor: theme.accent }]]}
                    onPress={() => handleToggleCurrency('VES')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.toggleBtnText, loanCurrency === 'VES' && styles.toggleBtnTextActive]}>
                      Bs. VES (Bolívares)
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Campo de Entrada Único */}
                <View style={styles.currencyFieldBlock}>
                  <View style={styles.currencyHeaderRow}>
                    <Text style={styles.label}>
                      {loanCurrency === 'USD' ? 'Monto a solicitar en Dólares' : 'Monto a solicitar en Bolívares'}
                    </Text>
                    <View style={[styles.currencyActiveBadge, { borderColor: theme.cardBorder, backgroundColor: theme.badgeBg }]}>
                      <Text style={[styles.currencyActiveBadgeText, { color: theme.accent }]}>
                        {loanCurrency === 'USD' ? 'USD ($)' : 'Bs. (VES)'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.currencyInputRow}>
                    <Text style={styles.currencyPrefixText}>{loanCurrency === 'USD' ? '$' : 'Bs.'}</Text>
                    <TextInput 
                      style={[styles.input, styles.currencyInnerInput, loanCurrency === 'VES' && { paddingLeft: 48 }]} 
                      keyboardType="decimal-pad" 
                      value={amount} 
                      onChangeText={setAmount}
                      onBlur={handleAmountBlur}
                      placeholder={loanCurrency === 'USD' ? "Ej: 50,00" : "Ej: 2.710,00"}
                      placeholderTextColor="#64748b"
                    />
                  </View>
                </View>

                {/* Tarjeta de Contravalor Dinámico */}
                <View style={styles.countervalueCard}>
                  <View style={styles.countervalueHeader}>
                    <Text style={styles.countervalueLabel}>
                      {loanCurrency === 'USD' ? 'Equivalente en Bolívares:' : 'Equivalente en Dólares:'}
                    </Text>
                    <Text style={styles.countervalueRateTag}>
                      Tasa: {effectiveBcvRate ? `${formatVE(effectiveBcvRate)} Bs/USD` : 'Consultando...'}
                    </Text>
                  </View>
                  <Text style={styles.countervalueMainAmount}>
                    {loanCurrency === 'USD'
                      ? `≈ Bs. ${countervalueBs !== null ? formatVE(countervalueBs) : '0,00'}`
                      : `≈ $ ${countervalueUsd !== null ? formatVE(countervalueUsd) : '0,00'} USD`
                    }
                  </Text>
                  <Text style={styles.countervalueSubtext}>
                    {loanCurrency === 'USD'
                      ? '💡 Contravalor dinámico calculado a la tasa oficial del día.'
                      : '💡 El préstamo se registrará por su equivalente en USD a la tasa del día.'}
                  </Text>
                </View>
              </View>
              
              <Text style={styles.label}>Fecha Límite Sugerida</Text>
              <TouchableOpacity
                style={styles.input}
                onPress={() => {
                  if (estimatedDate) {
                    setDateObj(parseLocalDate(estimatedDate));
                  }
                  setShowDatePicker(true);
                }}
              >
                <Text style={{color: estimatedDate ? '#fff' : '#94a3b8'}}>{estimatedDate || "Tocar para seleccionar fecha"}</Text>
              </TouchableOpacity>
              {showDatePicker && (
                <DateTimePicker
                  value={dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date()}
                  mode="date"
                  display="default"
                  onChange={onDateChange}
                />
              )}
              
              <Text style={styles.label}>Motivo</Text>
              <TextInput style={[styles.input, { height: 80, textAlignVertical: 'top' }]} multiline value={motive} onChangeText={setMotive} />
              
              <Text style={styles.label}>Métodos de Pago que Aceptas</Text>
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20}}>
                {AVAILABLE_PAYMENT_METHODS.map(method => {
                  const isSelected = acceptedMethods.includes(method);
                  const isDisabled =
                    method !== "Pago Móvil" &&
                    method !== "Transferencia Bancaria" &&
                    method !== "Efectivo USD";
                  return (
                    <TouchableOpacity 
                      key={method} 
                      style={[
                        styles.methodChip, 
                        isSelected && styles.methodChipSelected,
                        isDisabled && { opacity: 0.5, backgroundColor: '#334155', borderColor: 'transparent' }
                      ]}
                      onPress={() => {
                        if (isDisabled) {
                          Alert.alert("En desarrollo", "Esta opción de pago aún no está implementada.");
                          return;
                        }
                        toggleMethod(method);
                      }}
                      activeOpacity={isDisabled ? 1 : 0.7}
                    >
                      <Text style={[styles.methodChipText, isSelected && {color: '#fff'}, isDisabled && {color: '#94a3b8'}]}>{method}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.modalCancel} onPress={() => setShowModal(false)}><Text style={styles.modalCancelText}>Cerrar</Text></TouchableOpacity>
                <TouchableOpacity style={styles.modalSubmit} onPress={handleCreateRequest} disabled={submitting}>
                  {submitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.modalSubmitText}>Enviar</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal para Configurar Datos de Pago */}
      <PaymentConfigModal
        visible={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        onSuccess={(savedConfig) => {
          setPaymentConfig(savedConfig);
          setPaymentConfigLoaded(true);
        }}
        initialConfig={paymentConfig}
      />

      {/* Modal para Prometer Aporte */}
      <Modal visible={showPledgeModal} animationType="fade" transparent={true} statusBarTranslucent={true} onRequestClose={() => setShowPledgeModal(false)}>
        <KeyboardAvoidingView 
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Prometer Aporte 🤝</Text>
            <Text style={{color: '#94a3b8', marginBottom: 5}}>Vas a prometer un aporte para: {selectedLoan?.requester_name}</Text>
            {selectedLoan && (() => {
              const remainingUsd = Math.max(
                0,
                selectedLoan.amount_usd -
                  ((selectedLoan.amount_pledged || 0) +
                    (selectedLoan.amount_paid || 0) +
                    (selectedLoan.amount_verified || 0))
              );
              const remainingStr = remainingUsd.toFixed(2);
              return (
                <>
                  <Text style={{color: '#38bdf8', fontSize: 13, fontWeight: '600', marginBottom: 12}}>
                    Faltan por fondear: ${remainingStr} (de ${selectedLoan.amount_usd})
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <Text style={[styles.label, { marginBottom: 0 }]}>Monto a prometer (USD)</Text>
                    {remainingUsd > 0 && (
                      <TouchableOpacity
                        onPress={() => setPledgeAmount(remainingStr)}
                        activeOpacity={0.75}
                        style={{
                          backgroundColor: 'rgba(56, 189, 248, 0.16)',
                          borderColor: 'rgba(56, 189, 248, 0.45)',
                          borderWidth: 1,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                        }}
                      >
                        <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '700' }}>
                          Prometer todo (${remainingStr})
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              );
            })()}
            <TextInput style={styles.input} keyboardType="numeric" value={pledgeAmount} onChangeText={setPledgeAmount} placeholder="Ej: 50" placeholderTextColor="#475569" />
            
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setShowPledgeModal(false)}><Text style={styles.modalCancelText}>Cancelar</Text></TouchableOpacity>
              <TouchableOpacity style={styles.modalSubmit} onPress={handlePledge} disabled={pledging}>
                {pledging ? <ActivityIndicator color="#fff" /> : <Text style={styles.modalSubmitText}>Prometer</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal para Notificar Pago */}
      <Modal visible={showNotifyModal} animationType="fade" transparent={true} statusBarTranslucent={true} onRequestClose={() => setShowNotifyModal(false)}>
        <KeyboardAvoidingView 
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            <ScrollView 
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              contentContainerStyle={{ flexGrow: 1, paddingRight: 12, paddingBottom: keyboardVisible ? 35 : 15 }}
            >
              <Text style={styles.modalTitle}>Notificar Pago 💸</Text>
              <Text style={{color: '#94a3b8', marginBottom: 15}}>Notificando pago de ${selectedContrib?.amount_usd}</Text>

              {isBcvOutdated && (
                <View style={{backgroundColor: 'rgba(239, 68, 68, 0.2)', padding: 10, borderRadius: 8, marginBottom: 15}}>
                  <Text style={{color: '#ef4444', fontSize: 13, fontWeight: 'bold'}}>⚠️ La tasa BCV ({bcvDate}) podría estar desactualizada.</Text>
                  <Text style={{color: '#f8fafc', fontSize: 13, marginTop: 5}}>Puedes ingresar la tasa actual a continuación si deseas ajustar el cálculo en Bolívares:</Text>
                  <TextInput 
                    style={[styles.input, {marginTop: 10, marginBottom: 0, height: 40}]} 
                    placeholder="Ej. 45.50" 
                    placeholderTextColor="#94a3b8" 
                    keyboardType="numeric" 
                    value={manualBcvRate} 
                    onChangeText={setManualBcvRate} 
                  />
                </View>
              )}
              
              <Text style={styles.label}>¿Cómo transfieres?</Text>
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20}}>
                {(selectedLoan?.accepted_payment_methods?.length > 0 ? selectedLoan.accepted_payment_methods : AVAILABLE_PAYMENT_METHODS).map(method => {
                  const isSelected = notifyMethod === method;
                  const isDisabled =
                    method !== "Pago Móvil" &&
                    method !== "Transferencia Bancaria" &&
                    method !== "Efectivo USD";
                  return (
                    <TouchableOpacity 
                      key={method} 
                      style={[
                        styles.methodChip, 
                        isSelected && styles.methodChipSelected,
                        isDisabled && { opacity: 0.5, backgroundColor: '#334155', borderColor: 'transparent' }
                      ]}
                      onPress={() => {
                        if (isDisabled) {
                          Alert.alert("En desarrollo", "Esta opción de pago aún no está implementada.");
                          return;
                        }
                        setNotifyMethod(method);
                      }}
                      activeOpacity={isDisabled ? 1 : 0.7}
                    >
                      <Text style={[styles.methodChipText, isSelected && {color: '#fff'}, isDisabled && {color: '#94a3b8'}]}>{method}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {notifyMethod ? (
                <View style={{backgroundColor: 'rgba(59, 130, 246, 0.1)', padding: 15, borderRadius: 8, marginBottom: 15}}>
                  <Text style={{color: '#60a5fa', fontWeight: 'bold', marginBottom: 10}}>Instrucciones de Pago ({notifyMethod}):</Text>
                  {(() => {
                    if (!selectedLoan?.requester_payment_methods_json) return <Text style={{color: '#94a3b8'}}>El solicitante no configuró datos para este método. Deberás coordinar por otro medio.</Text>;
                    try {
                      const config = JSON.parse(selectedLoan.requester_payment_methods_json)[notifyMethod];
                      if (!config) return <Text style={{color: '#94a3b8'}}>El solicitante no configuró datos para este método. Deberás coordinar por otro medio.</Text>;
                      if (notifyMethod === 'Efectivo USD' && typeof config === 'object') {
                        return (
                          <CashDeliveryCard
                            data={config}
                            montoUsd={selectedContrib?.amount_usd}
                            recipientName={selectedLoan?.requester_name}
                          />
                        );
                      }
                      if (notifyMethod === 'Transferencia Bancaria' && typeof config === 'object') {
                        const montoBs = effectiveBcvRate ? (selectedContrib?.amount_usd * effectiveBcvRate).toFixed(2) : null;
                        return (
                          <BankTransferCard
                            data={config}
                            montoBs={montoBs}
                            recipientName={selectedLoan?.requester_name}
                            tasaLabel={`Tasa BCV: ${effectiveBcvRate}`}
                            banks={banks}
                          />
                        );
                      }
                      if (notifyMethod === 'Pago Móvil' && typeof config === 'object') {
                        const getPrefix = (tipo) => {
                          if (!tipo || tipo === 'Persona' || tipo === 'V') return 'V';
                          if (tipo === 'Extranjero' || tipo === 'E') return 'E';
                          if (tipo === 'Comercio' || tipo === 'J') return 'J';
                          if (tipo === 'Gubernamental' || tipo === 'G') return 'G';
                          if (tipo === 'Comuna' || tipo === 'C') return 'C';
                          return tipo[0] || 'V';
                        };
                        const docPrefix = getPrefix(config.tipo_doc);
                        const safeDoc = `${docPrefix}-${config.cedula || ''}`;
                        const safeBanco = config.banco || '';
                        const safeTelefono = config.telefono || '';
                        
                        const montoBs = effectiveBcvRate ? (selectedContrib?.amount_usd * effectiveBcvRate).toFixed(2) : null;
                        const montoText = montoBs ? ` | Monto: ${montoBs} Bs` : '';
                        
                        const copyField = async (label, value) => {
                          await Clipboard.setStringAsync(value);
                          setCopiedField(label);
                          setTimeout(() => setCopiedField(null), 2000);
                        };
                        const copyAll = async () => {
                          const text = `Banco: ${safeBanco} | ${safeDoc} | ${safeTelefono}${montoText}`;
                          await Clipboard.setStringAsync(text);
                          setCopiedField('all');
                          setTimeout(() => setCopiedField(null), 2000);
                        };
                        return (
                          <View>
                            {montoBs && (
                              <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('monto', montoBs)}>
                                <View>
                                  <Text style={styles.copyDataLabel}>Monto a pagar (Tasa BCV: {effectiveBcvRate})</Text>
                                  <Text style={[styles.copyDataValue, {color: '#10b981'}]}>{montoBs} Bs</Text>
                                </View>
                                <Text style={styles.copyIcon}>{copiedField === 'monto' ? '✓' : '📋'}</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('banco', safeBanco)}>
                              <View style={{ flex: 1, paddingRight: 8 }}>
                                <Text style={styles.copyDataLabel}>Banco</Text>
                                <Text style={styles.copyDataValue}>{getBankLabel(safeBanco, banks)}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'banco' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('doc', safeDoc)}>
                              <View>
                                <Text style={styles.copyDataLabel}>Documento</Text>
                                <Text style={styles.copyDataValue}>{safeDoc}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'doc' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('tel', safeTelefono)}>
                              <View>
                                <Text style={styles.copyDataLabel}>Teléfono</Text>
                                <Text style={styles.copyDataValue}>{safeTelefono}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'tel' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyAllButton} onPress={copyAll}>
                              <Text style={styles.copyAllButtonText}>
                                {copiedField === 'all' ? '✅ ¡Copiado!' : '📋  Copiar todo para el banco'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        );
                      }
                      return <Text style={{color: '#f8fafc', fontSize: 16}}>{config}</Text>;
                    } catch(e) {
                      return <Text style={{color: '#94a3b8'}}>Error al leer configuración.</Text>;
                    }
                  })()}
                </View>
              ) : null}

              {notifyMethod === 'Efectivo USD' ? (
                <>
                  <CashPayrollInput
                    targetAmount={parseFloat(repayAmount) || selectedContrib?.amount_usd || 0}
                    payroll={cashPayroll}
                    onPayrollChange={setCashPayroll}
                    serials={cashSerials}
                    onSerialsChange={setCashSerials}
                    deliveryNote={cashDeliveryNote}
                    onDeliveryNoteChange={setCashDeliveryNote}
                  />

                  <Text style={styles.label}>Foto de los billetes o entrega (Opcional)</Text>
                  <TouchableOpacity style={[styles.input, {alignItems: 'center', backgroundColor: 'rgba(59, 130, 246, 0.1)'}]} onPress={pickImage}>
                    <Text style={{color: '#60a5fa', fontWeight: 'bold'}}>{receiptUri ? "📷 Cambiar Foto de Billetes" : "📎 Adjuntar Foto de Billetes (Opcional)"}</Text>
                  </TouchableOpacity>
                  {receiptUri && (
                    <View style={{ marginBottom: 15 }}>
                      <Image source={{ uri: receiptUri }} style={{ width: '100%', height: 160, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.3)' }} resizeMode="contain" />
                      <TouchableOpacity onPress={() => setReceiptUri(null)} style={{ marginTop: 8, alignSelf: 'center' }}>
                        <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>🗑️ Quitar foto</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              ) : (
                <>
                  <Text style={styles.label}>Referencia (Opcional)</Text>
                  <TextInput style={[styles.input, {marginBottom: 10}]} value={referenceText} onChangeText={setReferenceText} placeholder="Ej. Número de referencia o nota" placeholderTextColor="#475569" />

                  <Text style={styles.label}>Comprobante (Opcional)</Text>
                  <TouchableOpacity style={[styles.input, {alignItems: 'center', backgroundColor: 'rgba(59, 130, 246, 0.1)'}]} onPress={pickImage}>
                    <Text style={{color: '#60a5fa', fontWeight: 'bold'}}>{receiptUri ? "📎 Cambiar Comprobante" : "📎 Adjuntar Comprobante"}</Text>
                  </TouchableOpacity>
                  {receiptUri && (
                    <View style={{ marginBottom: 15 }}>
                      <Image source={{ uri: receiptUri }} style={{ width: '100%', height: 160, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.3)' }} resizeMode="contain" />
                      <TouchableOpacity onPress={() => setReceiptUri(null)} style={{ marginTop: 8, alignSelf: 'center' }}>
                        <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>🗑️ Quitar comprobante</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
              
              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.modalCancel} onPress={() => setShowNotifyModal(false)}><Text style={styles.modalCancelText}>Cancelar</Text></TouchableOpacity>
                <TouchableOpacity style={styles.modalSubmit} onPress={handleNotify} disabled={notifying}>
                  {notifying ? <ActivityIndicator color="#fff" /> : <Text style={styles.modalSubmitText}>Confirmar</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal para Notificar Devolución */}
      <Modal visible={showRepayModal} animationType="slide" transparent={true} statusBarTranslucent={true} onRequestClose={() => setShowRepayModal(false)}>
        <KeyboardAvoidingView 
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            <ScrollView 
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled={true}
              contentContainerStyle={{ flexGrow: 1, paddingRight: 12, paddingBottom: keyboardVisible ? 35 : 15 }}
            >
              <Text style={styles.modalTitle}>Devolver Dinero</Text>
              
              {selectedContrib && selectedLoan && (
                <View style={{marginBottom: 15, padding: 12, backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 8}}>
                  <Text style={{color: '#f8fafc', fontSize: 14}}>
                    Acreedor: <Text style={{fontWeight: 'bold'}}>{selectedContrib.funder_name}</Text>
                  </Text>
                  <Text style={{color: '#94a3b8', fontSize: 13, marginTop: 2}}>
                    Monto original del aporte: <Text style={{fontWeight: '600'}}>${selectedContrib.amount_usd} USD</Text>
                  </Text>
                  {(() => {
                    const totalRepaid = (selectedContrib.repayments || []).reduce(
                      (sum, r) => sum + (parseFloat(r.amount_usd) || 0),
                      0
                    );
                    const remaining = Math.max(0, +(selectedContrib.amount_usd - totalRepaid).toFixed(2));
                    if (totalRepaid > 0) {
                      return (
                        <View style={{marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)'}}>
                          <Text style={{color: '#34d399', fontSize: 12.5}}>
                            Devoluciones previas: ${totalRepaid} USD
                          </Text>
                          <Text style={{color: '#facc15', fontSize: 13, fontWeight: '700', marginTop: 2}}>
                            Saldo pendiente por devolver: ${remaining} USD
                          </Text>
                        </View>
                      );
                    }
                    return null;
                  })()}
                </View>
              )}

              {(() => {
                const isCashOriginal = isContribInCashUsd(selectedContrib, selectedLoan);
                if (isCashOriginal) {
                  return (
                    <View style={{backgroundColor: 'rgba(16, 185, 129, 0.15)', borderWidth: 1, borderColor: '#10b981', borderRadius: 8, padding: 12, marginBottom: 15}}>
                      <Text style={{color: '#34d399', fontSize: 13, fontWeight: 'bold'}}>💵 Devolución en Efectivo USD</Text>
                      <Text style={{color: '#f8fafc', fontSize: 12.5, marginTop: 4}}>
                        El aporte original fue en dólares en efectivo. La devolución debe entregarse en dólares en efectivo.
                      </Text>
                    </View>
                  );
                } else if (isBcvOutdated) {
                  return (
                    <View style={{backgroundColor: 'rgba(239, 68, 68, 0.2)', padding: 10, borderRadius: 8, marginBottom: 15}}>
                      <Text style={{color: '#ef4444', fontSize: 13, fontWeight: 'bold'}}>⚠️ La tasa BCV ({bcvDate}) podría estar desactualizada.</Text>
                      <Text style={{color: '#f8fafc', fontSize: 13, marginTop: 5}}>Ingresa la tasa actual a continuación si deseas ajustar el cálculo en Bolívares:</Text>
                      <TextInput 
                        style={[styles.input, {marginTop: 10, marginBottom: 0, height: 40}]} 
                        placeholder="Ej. 45.50" 
                        placeholderTextColor="#94a3b8" 
                        keyboardType="numeric" 
                        value={manualBcvRate} 
                        onChangeText={setManualBcvRate} 
                      />
                    </View>
                  );
                }
                return null;
              })()}

              <Text style={styles.label}>Monto a devolver (USD)</Text>
              <TextInput style={styles.input} keyboardType="numeric" value={repayAmount} onChangeText={setRepayAmount} placeholder="Ej. 10" placeholderTextColor="#475569" />

              <Text style={styles.label}>¿Cómo transfieres?</Text>
              <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 15}}>
                {(() => {
                  const isCashOriginal = isContribInCashUsd(selectedContrib, selectedLoan);
                  let methods = [];
                  if (selectedContrib?.funder_payment_methods_json) {
                    try {
                      methods = Object.keys(JSON.parse(selectedContrib.funder_payment_methods_json));
                    } catch (_) {}
                  }
                  const availableRepayMethods = isCashOriginal
                    ? ['Efectivo USD']
                    : (methods.filter(m => m === 'Pago Móvil' || m === 'Transferencia Bancaria').length > 0
                        ? methods.filter(m => m === 'Pago Móvil' || m === 'Transferencia Bancaria')
                        : ['Pago Móvil', 'Transferencia Bancaria']);

                  return availableRepayMethods.map(method => {
                    const isSelected = notifyMethod === method;
                    return (
                      <TouchableOpacity 
                        key={method} 
                        style={[styles.methodChip, isSelected && styles.methodChipSelected]}
                        onPress={() => setNotifyMethod(method)}
                      >
                        <Text style={[styles.methodChipText, isSelected && {color: '#fff'}]}>{method}</Text>
                      </TouchableOpacity>
                    );
                  });
                })()}
              </View>

              {notifyMethod ? (
                <View style={{backgroundColor: 'rgba(59, 130, 246, 0.1)', padding: 15, borderRadius: 8, marginBottom: 15}}>
                  <Text style={{color: '#60a5fa', fontWeight: 'bold', marginBottom: 10}}>Instrucciones de Pago de {selectedContrib?.funder_name} ({notifyMethod}):</Text>
                  {(() => {
                    try {
                      let parsedJson = {};
                      try {
                        parsedJson = JSON.parse(selectedContrib?.funder_payment_methods_json || '{}');
                      } catch (_) {}
                      const config = parsedJson[notifyMethod] || (notifyMethod === 'Efectivo USD' ? { lugar: 'Entrega acordada en persona' } : null);
                      if (!config) return <Text style={{color: '#94a3b8'}}>No tiene este método bien configurado.</Text>;
                      if (notifyMethod === 'Efectivo USD' && typeof config === 'object') {
                        return (
                          <CashDeliveryCard
                            data={config}
                            montoUsd={repayAmount || selectedContrib?.amount_usd}
                            recipientName={selectedContrib?.funder_name}
                          />
                        );
                      }
                      if (notifyMethod === 'Transferencia Bancaria' && typeof config === 'object') {
                        const montoBs = effectiveBcvRate && repayAmount ? (parseFloat(repayAmount) * effectiveBcvRate).toFixed(2) : null;
                        return (
                          <BankTransferCard
                            data={config}
                            montoBs={montoBs}
                            recipientName={selectedContrib?.funder_name}
                            tasaLabel={`Tasa BCV: ${effectiveBcvRate}`}
                            banks={banks}
                          />
                        );
                      }
                      if (notifyMethod === 'Pago Móvil' && typeof config === 'object') {
                        const getPrefix = (tipo) => {
                          if (!tipo || tipo === 'Persona' || tipo === 'V') return 'V';
                          if (tipo === 'Extranjero' || tipo === 'E') return 'E';
                          if (tipo === 'Comercio' || tipo === 'J') return 'J';
                          if (tipo === 'Gubernamental' || tipo === 'G') return 'G';
                          if (tipo === 'Comuna' || tipo === 'C') return 'C';
                          return tipo[0] || 'V';
                        };
                        const docPrefix = getPrefix(config.tipo_doc);
                        const safeDoc = `${docPrefix}-${config.cedula || ''}`;
                        const safeBanco = config.banco || '';
                        const safeTelefono = config.telefono || '';
                        
                        const montoBs = effectiveBcvRate && repayAmount ? (parseFloat(repayAmount) * effectiveBcvRate).toFixed(2) : null;
                        const montoText = montoBs ? ` | Monto: ${montoBs} Bs` : '';
                        
                        const copyField = async (label, value) => {
                          await Clipboard.setStringAsync(value);
                          setCopiedField(label);
                          setTimeout(() => setCopiedField(null), 2000);
                        };
                        const copyAll = async () => {
                          const text = `Banco: ${safeBanco} | ${safeDoc} | ${safeTelefono}${montoText}`;
                          await Clipboard.setStringAsync(text);
                          setCopiedField('all');
                          setTimeout(() => setCopiedField(null), 2000);
                        };
                        return (
                          <View>
                            {montoBs && (
                              <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('monto', montoBs)}>
                                <View>
                                  <Text style={styles.copyDataLabel}>Monto a pagar (Tasa BCV: {effectiveBcvRate})</Text>
                                  <Text style={[styles.copyDataValue, {color: '#10b981'}]}>{montoBs} Bs</Text>
                                </View>
                                <Text style={styles.copyIcon}>{copiedField === 'monto' ? '✓' : '📋'}</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('banco', safeBanco)}>
                              <View style={{ flex: 1, paddingRight: 8 }}>
                                <Text style={styles.copyDataLabel}>Banco</Text>
                                <Text style={styles.copyDataValue}>{getBankLabel(safeBanco, banks)}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'banco' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('doc', safeDoc)}>
                              <View>
                                <Text style={styles.copyDataLabel}>Documento</Text>
                                <Text style={styles.copyDataValue}>{safeDoc}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'doc' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyDataRow} onPress={() => copyField('tel', safeTelefono)}>
                              <View>
                                <Text style={styles.copyDataLabel}>Teléfono</Text>
                                <Text style={styles.copyDataValue}>{safeTelefono}</Text>
                              </View>
                              <Text style={styles.copyIcon}>{copiedField === 'tel' ? '✓' : '📋'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.copyAllButton} onPress={copyAll}>
                              <Text style={styles.copyAllButtonText}>
                                {copiedField === 'all' ? '✅ ¡Copiado!' : '📋  Copiar todo para el banco'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        );
                      }
                      return <Text style={{color: '#f8fafc', fontSize: 16}}>{config}</Text>;
                    } catch(e) {
                      return <Text style={{color: '#94a3b8'}}>Error al leer configuración.</Text>;
                    }
                  })()}
                </View>
              ) : null}

              {notifyMethod === 'Efectivo USD' ? (
                <>
                  <CashPayrollInput
                    targetAmount={parseFloat(repayAmount) || selectedContrib?.amount_usd || 0}
                    payroll={cashPayroll}
                    onPayrollChange={setCashPayroll}
                    serials={cashSerials}
                    onSerialsChange={setCashSerials}
                    deliveryNote={cashDeliveryNote}
                    onDeliveryNoteChange={setCashDeliveryNote}
                  />

                  <Text style={styles.label}>Foto de los billetes o entrega (Opcional)</Text>
                  <TouchableOpacity style={[styles.input, {alignItems: 'center', backgroundColor: 'rgba(59, 130, 246, 0.1)'}]} onPress={pickImage}>
                    <Text style={{color: '#60a5fa', fontWeight: 'bold'}}>{receiptUri ? "📷 Cambiar Foto de Billetes" : "📎 Adjuntar Foto de Billetes (Opcional)"}</Text>
                  </TouchableOpacity>
                  {receiptUri && (
                    <View style={{ marginBottom: 15 }}>
                      <Image source={{ uri: receiptUri }} style={{ width: '100%', height: 160, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.3)' }} resizeMode="contain" />
                      <TouchableOpacity onPress={() => setReceiptUri(null)} style={{ marginTop: 8, alignSelf: 'center' }}>
                        <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>🗑️ Quitar foto</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              ) : (
                <>
                  <Text style={styles.label}>Referencia (Opcional)</Text>
                  <TextInput style={[styles.input, {marginBottom: 10}]} value={referenceText} onChangeText={setReferenceText} placeholder="Ej. Número de referencia o nota" placeholderTextColor="#475569" />

                  <Text style={styles.label}>Comprobante (Opcional)</Text>
                  <TouchableOpacity style={[styles.input, {alignItems: 'center', backgroundColor: 'rgba(59, 130, 246, 0.1)'}]} onPress={pickImage}>
                    <Text style={{color: '#60a5fa', fontWeight: 'bold'}}>{receiptUri ? "📎 Cambiar Comprobante" : "📎 Adjuntar Comprobante"}</Text>
                  </TouchableOpacity>
                  {receiptUri && (
                    <View style={{ marginBottom: 15 }}>
                      <Image source={{ uri: receiptUri }} style={{ width: '100%', height: 160, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.3)' }} resizeMode="contain" />
                      <TouchableOpacity onPress={() => setReceiptUri(null)} style={{ marginTop: 8, alignSelf: 'center' }}>
                        <Text style={{ color: '#ef4444', fontSize: 13, fontWeight: '600' }}>🗑️ Quitar comprobante</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
              
              <View style={styles.modalActions}>
                <TouchableOpacity style={styles.modalCancel} onPress={() => setShowRepayModal(false)}><Text style={styles.modalCancelText}>Cancelar</Text></TouchableOpacity>
                <TouchableOpacity style={styles.modalSubmit} onPress={handleNotifyRepayment} disabled={repaying}>
                  {repaying ? <ActivityIndicator color="#fff" /> : <Text style={styles.modalSubmitText}>Confirmar</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Visor de Comprobantes */}
      <Modal 
        visible={receiptViewerVisible} 
        animationType="fade" 
        transparent={true}
        onRequestClose={() => setReceiptViewerVisible(false)}
      >
        <View style={styles.receiptModalOverlay}>
          <View style={styles.receiptModalCard}>
            <View style={styles.receiptModalHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.receiptModalTitle} numberOfLines={1}>
                  {selectedReceipt?.title || 'Comprobante de Pago'}
                </Text>
                {selectedReceipt?.amount && (
                  <Text style={styles.receiptModalSubtitle}>
                    Monto: <Text style={{ color: '#10b981', fontWeight: 'bold' }}>{selectedReceipt.amount}</Text>
                    {selectedReceipt?.method ? ` • Vía ${selectedReceipt.method}` : ''}
                  </Text>
                )}
                {selectedReceipt?.reference && (
                  <Text style={styles.receiptModalRef}>Ref: {selectedReceipt.reference}</Text>
                )}
              </View>
              <TouchableOpacity 
                style={styles.receiptCloseBtn}
                onPress={() => setReceiptViewerVisible(false)}
              >
                <Text style={styles.receiptCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.receiptImageContainer}>
              {imageLoading && (
                <View style={styles.receiptImageLoader}>
                  <ActivityIndicator size="large" color="#3b82f6" />
                  <Text style={{ color: '#94a3b8', marginTop: 10, fontSize: 13 }}>Cargando comprobante...</Text>
                </View>
              )}
              {imageError ? (
                <View style={styles.receiptErrorContainer}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>⚠️</Text>
                  <Text style={{ color: '#f8fafc', fontWeight: 'bold', fontSize: 14 }}>No se pudo cargar la imagen previa</Text>
                  <Text style={{ color: '#94a3b8', fontSize: 12, textAlign: 'center', marginTop: 4, paddingHorizontal: 20 }}>
                    Puedes abrir el comprobante directamente en tu navegador o visor externo.
                  </Text>
                </View>
              ) : (
                selectedReceipt?.url && (
                  <Image
                    source={{ uri: selectedReceipt.url }}
                    style={styles.receiptImage}
                    resizeMode="contain"
                    onLoadStart={() => setImageLoading(true)}
                    onLoadEnd={() => setImageLoading(false)}
                    onError={() => {
                      setImageLoading(false);
                      setImageError(true);
                    }}
                  />
                )
              )}
            </View>

            <View style={styles.receiptModalFooter}>
              {selectedReceipt?.url && (
                <TouchableOpacity 
                  style={styles.receiptExternalBtn}
                  onPress={() => {
                    if (selectedReceipt?.url) {
                      Linking.openURL(selectedReceipt.url);
                    }
                  }}
                >
                  <Text style={styles.receiptExternalBtnText}>🔗 Abrir completo en navegador</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity 
                style={styles.receiptDismissBtn}
                onPress={() => setReceiptViewerVisible(false)}
              >
                <Text style={styles.receiptDismissBtnText}>Cerrar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal Rechazar Pago o Devolución */}
      <Modal visible={showRejectModal} animationType="slide" transparent={true} onRequestClose={() => setShowRejectModal(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
              <Text style={[styles.modalTitle, { color: '#f87171' }]}>✕ {rejectType === 'contribution' ? 'Rechazar Pago de Aporte' : 'Rechazar Devolución'}</Text>
              <Text style={styles.modalSubtitle}>
                {rejectType === 'contribution'
                  ? `Indica al aportante el motivo por el cual no se acredita este pago de $${rejectTarget?.amount_usd} USD. El aporte volverá a estado prometido para que el socio pueda corregirlo.`
                  : `Indica al prestatario el motivo por el cual no se acredita esta devolución de $${rejectTarget?.amount_usd} USD para que pueda verificar sus datos y reenviarla.`}
              </Text>

              <Text style={styles.inputLabel}>Motivo del Rechazo *</Text>
              <TextInput
                style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
                value={rejectReason}
                onChangeText={setRejectReason}
                placeholder="Ej: No aparece en cuenta bancaria, monto incompleto, comprobante ilegible..."
                placeholderTextColor="#64748b"
                multiline
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancel}
                  onPress={() => {
                    setShowRejectModal(false);
                    setRejectTarget(null);
                    setRejectReason('');
                  }}
                  disabled={rejecting}
                >
                  <Text style={styles.modalCancelText}>Cancelar</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.modalSubmit, { backgroundColor: '#ef4444' }]}
                  onPress={handleConfirmReject}
                  disabled={rejecting}
                >
                  {rejecting ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={styles.modalSubmitText}>Rechazar</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.screenBg },
  header: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 15, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.1)' },
  title: { fontSize: 28, fontWeight: 'bold', color: '#f8fafc' },
  addButton: { backgroundColor: theme.accent, paddingHorizontal: 15, paddingVertical: 8, borderRadius: 8, justifyContent: 'center' },
  addButtonText: { color: '#fff', fontWeight: 'bold' },
  bcvRateContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: -8,
    marginBottom: 4,
  },
  bcvRateText: {
    color: '#94a3b8',
    fontSize: 13,
  },
  bcvRateTextOutdated: {
    color: '#ef4444',
    fontWeight: '500',
  },
  bcvOutdatedBadge: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  bcvOutdatedBadgeText: {
    color: '#ef4444',
    fontSize: 11,
    fontWeight: 'bold',
  },
  missingPmBanner: {
    marginHorizontal: 15,
    marginTop: 12,
    marginBottom: 4,
    padding: 12,
    backgroundColor: 'rgba(234, 179, 8, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(234, 179, 8, 0.4)',
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  missingPmBannerIconBox: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(234, 179, 8, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  missingPmBannerIcon: {
    fontSize: 20,
  },
  missingPmBannerTitle: {
    color: '#fef08a',
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  missingPmBannerSubtitle: {
    color: '#cbd5e1',
    fontSize: 12,
    lineHeight: 16,
  },
  missingPmBannerArrow: {
    color: '#facc15',
    fontSize: 22,
    fontWeight: 'bold',
  },
  tabsContainer: { flexDirection: 'row', paddingHorizontal: 20, marginTop: 15, gap: 15 },
  tab: { paddingVertical: 8, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  activeTab: { borderBottomColor: theme.accent },
  tabText: { color: '#94a3b8', fontSize: 16, fontWeight: 'bold' },
  activeTabText: { color: theme.accent },
  emptyText: { color: '#94a3b8', textAlign: 'center', marginTop: 50 },
  card: { backgroundColor: theme.cardBg, borderRadius: 12, padding: 15, marginBottom: 15, borderWidth: 1, borderColor: theme.cardBorder },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  badge: { backgroundColor: 'rgba(59, 130, 246, 0.2)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgeText: { color: '#60a5fa', fontSize: 12, fontWeight: 'bold' },
  amountText: { fontSize: 22, fontWeight: 'bold', color: '#f8fafc' },
  requesterName: { fontSize: 16, fontWeight: 'bold', color: '#f8fafc', marginBottom: 4 },
  motiveText: { color: '#94a3b8', fontSize: 14, marginBottom: 10 },
  dateText: { color: '#8b5cf6', fontSize: 13, fontWeight: 'bold', marginBottom: 5 },
  methodsText: { color: '#cbd5e1', fontSize: 12, marginBottom: 10, fontStyle: 'italic' },
  acceptedMethodsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  acceptedMethodsLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  progressContainer: { backgroundColor: 'rgba(0,0,0,0.2)', padding: 10, borderRadius: 8, marginBottom: 10 },
  progressText: { color: '#cbd5e1', fontSize: 13, marginBottom: 2 },
  contribsList: { marginTop: 12, gap: 8 },
  contribsTitle: { color: '#94a3b8', fontWeight: '700', marginBottom: 6, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase' },
  // Nuevo diseño de tarjeta de aporte
  contribCard: {
    borderRadius: 10,
    borderLeftWidth: 4,
    padding: 12,
    marginBottom: 0,
  },
  contribCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  contribAvatarWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  contribAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contribName: { color: '#f1f5f9', fontSize: 14, fontWeight: '700' },
  contribAmountLine: { color: '#94a3b8', fontSize: 12, marginTop: 1 },
  contribStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
  },
  contribStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  contribMeta: {
    backgroundColor: 'rgba(0,0,0,0.15)',
    borderRadius: 6,
    padding: 7,
    marginTop: 4,
    gap: 3,
  },
  contribMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  contribMetaIcon: { fontSize: 12, width: 16 },
  contribMetaText: { color: '#94a3b8', fontSize: 12 },
  methodBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginVertical: 2,
  },
  methodBadgeIcon: {
    fontSize: 13,
  },
  methodBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  remainingRepayBox: {
    backgroundColor: 'rgba(250, 204, 21, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.25)',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginTop: 8,
    marginBottom: 2,
  },
  remainingRepayText: {
    fontSize: 12.5,
    color: '#cbd5e1',
  },
  contribActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    flexWrap: 'wrap',
  },
  contribActionPrimary: {
    backgroundColor: '#1d4ed8',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    flex: 1,
    alignItems: 'center',
    minWidth: 120,
  },
  contribActionPrimaryText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  contribActionDanger: {
    backgroundColor: 'rgba(239,68,68,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  contribActionDangerText: { color: '#f87171', fontSize: 13, fontWeight: '700' },
  repaymentsList: { marginTop: 8, gap: 6 },
  repaymentRow: {
    backgroundColor: 'rgba(0,0,0,0.15)',
    borderRadius: 6,
    borderWidth: 1,
    padding: 8,
  },
  repaymentAmount: { fontSize: 13, fontWeight: '700' },
  repaymentBadge: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  receiptLinkBtn: {
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  receiptLinkText: {
    color: '#60a5fa',
    fontSize: 12,
    fontWeight: '600',
  },
  receiptLinkBtnSmall: {
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.3)',
    borderRadius: 5,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginTop: 5,
    alignSelf: 'flex-start',
  },
  receiptLinkTextSmall: {
    color: '#60a5fa',
    fontSize: 11,
    fontWeight: '600',
  },
  smallActionBtn: { backgroundColor: '#3b82f6', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },
  smallActionText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },
  cardFooter: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)', paddingTop: 15, marginTop: 5 },
  actionButton: { backgroundColor: theme.accent, padding: 12, borderRadius: 8, alignItems: 'center' },
  actionButtonText: { color: '#fff', fontWeight: 'bold' },
  cancelButton: { backgroundColor: 'rgba(239, 68, 68, 0.1)', borderWidth: 1, borderColor: 'rgba(239, 68, 68, 0.3)' },
  cancelButtonText: { color: '#ef4444', fontWeight: 'bold' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 20 },
  modalOverlayShifted: { justifyContent: 'flex-start', paddingTop: Platform.OS === 'android' ? 35 : 55 },
  modalContent: { backgroundColor: theme.cardBg, borderRadius: 16, padding: 22, paddingRight: 14 },
  modalTitle: { fontSize: 20, fontWeight: 'bold', color: '#fff', marginBottom: 20 },
  label: { color: '#94a3b8', marginBottom: 5, fontSize: 14 },
  input: { backgroundColor: 'rgba(0,0,0,0.3)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', borderRadius: 8, color: '#fff', padding: 12, marginBottom: 15 },
  currencySelectorContainer: {
    marginBottom: 15,
  },
  toggleContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBtnActive: {
    backgroundColor: theme.accent,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 2,
  },
  toggleBtnText: {
    color: '#94a3b8',
    fontSize: 13,
    fontWeight: '600',
  },
  toggleBtnTextActive: {
    color: '#fff',
    fontWeight: 'bold',
  },
  currencyFieldBlock: {
    marginBottom: 6,
  },
  currencyHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  currencyActiveBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  currencyActiveBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  currencyInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  currencyPrefixText: {
    position: 'absolute',
    left: 14,
    zIndex: 1,
    color: '#94a3b8',
    fontWeight: '700',
    fontSize: 15,
    top: 13,
  },
  currencyInnerInput: {
    flex: 1,
    paddingLeft: 36,
    marginBottom: 4,
    fontSize: 16,
    fontWeight: '600',
  },
  countervalueCard: {
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 10,
    padding: 12,
    marginTop: 4,
    marginBottom: 4,
  },
  countervalueHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  countervalueLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
  },
  countervalueRateTag: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '500',
  },
  countervalueMainAmount: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: 'bold',
    marginVertical: 2,
  },
  countervalueSubtext: {
    color: '#64748b',
    fontSize: 11,
    fontStyle: 'italic',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10, gap: 10, paddingRight: 4 },
  modalCancel: { padding: 12, borderRadius: 8 },
  modalCancelText: { color: '#94a3b8', fontWeight: 'bold' },
  modalSubmit: { backgroundColor: theme.accent, padding: 12, borderRadius: 8, minWidth: 100, alignItems: 'center' },
  modalSubmitText: { color: '#fff', fontWeight: 'bold' },
  methodChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, borderWidth: 1, borderColor: theme.accent, backgroundColor: 'transparent' },
  methodChipSelected: { backgroundColor: theme.accent },
  methodChipText: { color: theme.accent, fontSize: 13, fontWeight: 'bold' },
  methodPill: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'transparent', alignItems: 'center' },
  methodPillActive: { borderColor: '#10b981', backgroundColor: 'rgba(16, 185, 129, 0.1)' },
  methodPillText: { color: '#94a3b8', fontSize: 14 },
  methodPillTextActive: { color: '#10b981', fontSize: 14, fontWeight: 'bold' },
  copyDataRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.2)', borderRadius: 8, padding: 12, marginBottom: 8 },
  copyDataLabel: { color: '#94a3b8', fontSize: 11, marginBottom: 2 },
  copyDataValue: { color: '#f1f5f9', fontSize: 17, fontWeight: 'bold', letterSpacing: 1 },
  copyIcon: { fontSize: 18, opacity: 0.8 },
  copyAllButton: { backgroundColor: 'rgba(59, 130, 246, 0.25)', borderWidth: 1, borderColor: '#3b82f6', borderRadius: 8, padding: 12, alignItems: 'center', marginTop: 6 },
  copyAllButtonText: { color: '#93c5fd', fontWeight: 'bold', fontSize: 14 },
  receiptModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    padding: 15,
  },
  receiptModalCard: {
    backgroundColor: theme.cardBg,
    borderRadius: 16,
    maxHeight: '90%',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  receiptModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  receiptModalTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: 'bold',
  },
  receiptModalSubtitle: {
    color: '#94a3b8',
    fontSize: 13,
    marginTop: 3,
  },
  receiptModalRef: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 2,
  },
  receiptCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  receiptCloseText: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: 'bold',
  },
  receiptImageContainer: {
    height: 380,
    backgroundColor: '#0a0f1d',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  receiptImage: {
    width: '100%',
    height: '100%',
  },
  receiptImageLoader: {
    position: 'absolute',
    justifyContent: 'center',
    alignItems: 'center',
  },
  receiptErrorContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  receiptModalFooter: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    gap: 8,
  },
  receiptExternalBtn: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    borderWidth: 1,
    borderColor: '#3b82f6',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  receiptExternalBtnText: {
    color: '#93c5fd',
    fontSize: 13,
    fontWeight: 'bold',
  },
  receiptDismissBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  receiptDismissBtnText: {
    color: '#e2e8f0',
    fontSize: 14,
    fontWeight: '600',
  },
});
