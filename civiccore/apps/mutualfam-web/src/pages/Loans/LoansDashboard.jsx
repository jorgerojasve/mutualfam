import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { loansApi, useAuthStore, eventBus } from '@civiccore/sdk';
import { X, Check, Copy, WifiOff, RefreshCw } from 'lucide-react';
import { VENEZUELAN_BANKS, getBankLabel } from '../../utils/banks.js';
import { formatVE, parseVEAmount } from '../../utils/currency.js';
import { formatDateTime } from '../../utils/dates.js';
import {
  formatCashPaymentSummary,
  hasConfiguredPaymentMethods as checkConfiguredPaymentMethods,
  getAvailablePaymentMethods,
  loadUserPaymentConfig,
} from '../../utils/paymentConfig.js';
import CashDeliveryCard from '../../components/Common/CashDeliveryCard.jsx';
import BankTransferCard from '../../components/Common/BankTransferCard.jsx';
import CashPayrollInput from '../../components/Common/CashPayrollInput.jsx';
import PaymentConfigModal from '../../components/Common/PaymentConfigModal.jsx';
import { OfflineEmptyState, OfflineNoticeBanner } from '../../components/Common/OfflineEmptyState.jsx';

const getInitialCachedLoans = () => {
  try {
    const raw = localStorage.getItem('auth_user_org');
    const org = raw ? JSON.parse(raw) : null;
    const orgId = org?.id || org?.activeOrg?.id;
    if (orgId) {
      const cached = localStorage.getItem(`cached_loans_${orgId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    }
  } catch (_) {}
  return [];
};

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

export default function LoansDashboard() {
  const initialLoans = getInitialCachedLoans();
  const [loans, setLoans] = useState(initialLoans);
  const [loading, setLoading] = useState(initialLoans.length === 0);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [amount, setAmount] = useState('');
  const [loanCurrency, setLoanCurrency] = useState(() => localStorage.getItem('loan_currency_pref') || 'USD'); // 'USD' | 'VES'
  const [motive, setMotive] = useState('');
  const [estimatedDate, setEstimatedDate] = useState('');
  const [acceptedMethods, setAcceptedMethods] = useState([]);
  const [submittingLoan, setSubmittingLoan] = useState(false);

  // Estados homologados con Android (Tasa BCV, Filtro Vigentes/Historial, Datos de Pago)
  const [bcvRate, setBcvRate] = useState(null);
  const [filter, setFilter] = useState('active'); // 'active' | 'history'
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [paymentConfig, setPaymentConfig] = useState({});
  const [savingPayment, setSavingPayment] = useState(false);
  const [pagoMovilBanco, setPagoMovilBanco] = useState('');
  const [pagoMovilCedula, setPagoMovilCedula] = useState('');
  const [pagoMovilTelefono, setPagoMovilTelefono] = useState('');
  const [zelleEmail, setZelleEmail] = useState('');

  // Estados para prometer aporte (Web / iPhone)
  const [showPledgeModal, setShowPledgeModal] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [pledgeAmount, setPledgeAmount] = useState('');
  const [pledging, setPledging] = useState(false);

  // Estados para Notificar Pago (Homologado con Android)
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [selectedContrib, setSelectedContrib] = useState(null);
  const [notifyMethod, setNotifyMethod] = useState('Pago Móvil');
  const [referenceText, setReferenceText] = useState('');
  const [cashPayroll, setCashPayroll] = useState({});
  const [cashSerials, setCashSerials] = useState('');
  const [cashDeliveryNote, setCashDeliveryNote] = useState('');
  const [notifying, setNotifying] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptPreview, setReceiptPreview] = useState(null);

  // Estados para Devolver Préstamo (Repay)
  const [showRepayModal, setShowRepayModal] = useState(false);
  const [selectedRepayContrib, setSelectedRepayContrib] = useState(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState('Pago Móvil');
  const [repayReference, setRepayReference] = useState('');
  const [repayCashPayroll, setRepayCashPayroll] = useState({});
  const [repayCashSerials, setRepayCashSerials] = useState('');
  const [repayCashDeliveryNote, setRepayCashDeliveryNote] = useState('');
  const [repayReceiptFile, setRepayReceiptFile] = useState(null);
  const [repayReceiptPreview, setRepayReceiptPreview] = useState(null);
  const [repaying, setRepaying] = useState(false);

  // Estados para Visor de Comprobantes
  const [showReceiptViewer, setShowReceiptViewer] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  const { user, activeOrg, isOffline } = useAuthStore();
  const [connectionError, setConnectionError] = useState(false);

  const fetchLoans = async (silent = false) => {
    if (!silent) setLoading(true);
    setConnectionError(false);
    setError('');
    try {
      const data = await loansApi.getLoans();
      const list = Array.isArray(data) ? data : [];
      setLoans(list);
      if (activeOrg?.id) {
        try {
          localStorage.setItem(`cached_loans_${activeOrg.id}`, JSON.stringify(list));
        } catch (_) {}
      }
    } catch (err) {
      const isNet = !err?.response && (
        Boolean(err?.request) ||
        Boolean(err?.message && (
          err.message.includes('Network Error') ||
          err.message.includes('Failed to fetch') ||
          err.message.includes('Network request failed') ||
          err.code === 'ERR_NETWORK'
        ))
      );
      if (isNet) {
        setConnectionError(true);
        if (activeOrg?.id) {
          try {
            const cached = localStorage.getItem(`cached_loans_${activeOrg.id}`);
            if (cached) setLoans(JSON.parse(cached));
          } catch (_) {}
        }
      } else {
        setError(err.message || 'Error al cargar los préstamos.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const fetchPaymentConfig = async () => {
    try {
      const res = await loansApi.getPaymentMethods();
      const parsed = JSON.parse(res.payment_methods_json || '{}');
      setPaymentConfig(parsed);
      if (parsed['Pago Móvil']) {
        setPagoMovilBanco(parsed['Pago Móvil'].banco || '');
        setPagoMovilCedula(parsed['Pago Móvil'].cedula || '');
        setPagoMovilTelefono(parsed['Pago Móvil'].telefono || '');
      }
      if (parsed['Zelle']) {
        setZelleEmail(parsed['Zelle'].email || '');
      }
      return parsed;
    } catch (_) {
      return {};
    }
  };

  const hasConfiguredPaymentMethods = (config = paymentConfig) => {
    return checkConfiguredPaymentMethods(config);
  };

  useEffect(() => {
    if (activeOrg?.id) {
      try {
        const cached = localStorage.getItem(`cached_loans_${activeOrg.id}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setLoans(parsed);
            setLoading(false);
          }
        }
      } catch (_) {}
      fetchLoans(loans.length > 0);
      fetchPaymentConfig();
    } else {
      setLoans([]);
      setLoading(false);
    }
  }, [activeOrg?.id]);

  // Suscripción WebSocket a eventos de préstamos en vivo
  useEffect(() => {
    if (!activeOrg?.id) return;
    const handleLoansUpdate = () => {
      fetchLoans(true);
      fetchPaymentConfig();
    };

    const unsubs = [
      eventBus.subscribe('LOANS_CHANGED', handleLoansUpdate),
      eventBus.subscribe('RECONNECTED', handleLoansUpdate),
    ];

    return () => {
      unsubs.forEach(unsub => unsub && unsub());
    };
  }, [activeOrg?.id]);

  useEffect(() => {
    const rawApiUrl = (import.meta.env.VITE_API_URL || 'https://mutualfam-backend.fly.dev/api/v1')
      .toString().trim().replace(/[\r\n\t]/g, '').replace(/\/+$/, '');
    fetch(`${rawApiUrl}/config/`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.bcv_rate) setBcvRate(data.bcv_rate);
      })
      .catch(() => {});
  }, []);

  const handleToggleCurrency = (newCurr) => {
    if (newCurr === loanCurrency) return;
    const parsed = parseVEAmount(amount);
    if (parsed !== null && !isNaN(parsed) && parsed > 0 && bcvRate && bcvRate > 0) {
      if (newCurr === 'VES') {
        const calculatedBs = parsed * bcvRate;
        setAmount(formatVE(calculatedBs));
      } else {
        const calculatedUsd = parsed / bcvRate;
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
      localStorage.setItem('loan_currency_pref', newCurr);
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
  const countervalueBs = (loanCurrency === 'USD' && parsedLoanAmount !== null && bcvRate && bcvRate > 0)
    ? parsedLoanAmount * bcvRate
    : null;
  const countervalueUsd = (loanCurrency === 'VES' && parsedLoanAmount !== null && bcvRate && bcvRate > 0)
    ? parsedLoanAmount / bcvRate
    : null;

  const handleCopy = (field, text) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const getFullReceiptUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    const rawApiUrl = (import.meta.env.VITE_API_URL || 'https://mutualfam-backend.fly.dev/api/v1')
      .toString().trim().replace(/[\r\n\t]/g, '').replace(/\/+$/, '');
    const baseUrl = rawApiUrl.replace(/\/api\/v1\/?$/, '');
    const cleanPath = url.startsWith('/') ? url : `/${url}`;
    return `${baseUrl}${cleanPath}`;
  };

  const openReceiptViewer = (receiptUrl, title = 'Comprobante de Pago', extraInfo = {}) => {
    if (!receiptUrl) return;
    setSelectedReceipt({
      url: getFullReceiptUrl(receiptUrl),
      title,
      ...extraInfo
    });
    setShowReceiptViewer(true);
  };

  const handleOpenConfig = async () => {
    await fetchPaymentConfig();
    setShowConfigModal(true);
  };

  const handleSavePaymentConfig = async (e) => {
    e.preventDefault();
    setSavingPayment(true);
    try {
      const newConfig = { ...paymentConfig };
      if (pagoMovilBanco || pagoMovilCedula || pagoMovilTelefono) {
        newConfig['Pago Móvil'] = {
          banco: pagoMovilBanco,
          cedula: pagoMovilCedula,
          telefono: pagoMovilTelefono
        };
      }
      if (zelleEmail) {
        newConfig['Zelle'] = { email: zelleEmail };
      }
      await loansApi.savePaymentMethods({ payment_methods_json: JSON.stringify(newConfig) });
      setPaymentConfig(newConfig);
      setShowConfigModal(false);
      alert('Datos de pago guardados exitosamente.');
    } catch (err) {
      alert('Error al guardar datos de pago: ' + (err.message || 'Error desconocido'));
    } finally {
      setSavingPayment(false);
    }
  };

  // Abrir Modal de Solicitud de Préstamo validando que existan métodos configurados
  const handleOpenLoanRequest = async () => {
    try {
      const latestConfig = await loadUserPaymentConfig(paymentConfig);
      setPaymentConfig(latestConfig || {});
      if (!checkConfiguredPaymentMethods(latestConfig)) {
        if (window.confirm('Debes registrar al menos un método de pago antes de solicitar un préstamo para que los miembros de la mutual puedan transferirte o desembolsarte los fondos.\n\n¿Deseas configurar tus datos de pago ahora?')) {
          setShowConfigModal(true);
        }
        return;
      }
      const userAvail = getAvailablePaymentMethods(latestConfig);
      if (userAvail.length === 0) {
        if (window.confirm('No tienes ningún método de pago configurado con datos completos.\n\n¿Deseas configurar tus datos de pago ahora?')) {
          setShowConfigModal(true);
        }
        return;
      }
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
    } catch (err) {
      console.warn('Error al verificar datos de pago para préstamo:', err);
      setShowModal(true);
    }
  };

  // Alternar método de pago asegurando que esté debidamente cargado
  const toggleLoanMethod = (m) => {
    const available = getAvailablePaymentMethods(paymentConfig);
    const isConfigured = available.includes(m);
    if (!isConfigured) {
      if (window.confirm(`Aún no has configurado tus datos para ${m}.\n\n¿Deseas ir a "⚙️ Mis Datos de Pago" para cargarlos ahora?`)) {
        setShowConfigModal(true);
      }
      return;
    }
    const isCashUsd = m === 'Efectivo USD';
    const isBs = m === 'Pago Móvil' || m === 'Transferencia Bancaria';

    setAcceptedMethods((prev) => {
      const isCurrentlySelected = prev.includes(m);
      if (isCurrentlySelected) {
        return prev.filter((item) => item !== m);
      } else {
        if (isCashUsd) {
          // Si se selecciona efectivo en dólares debe deseleccionarse pago móvil y transferencia
          return ['Efectivo USD'];
        } else if (isBs) {
          // Si se selecciona pago móvil o transferencia debe deseleccionarse efectivo dólares
          return [...prev.filter((item) => item !== 'Efectivo USD'), m];
        } else {
          return [...prev, m];
        }
      }
    });
  };

  const handleCreateRequest = async (e) => {
    e.preventDefault();
    if (!activeOrg) {
      alert("Debes pertenecer a una mutual activa para solicitar préstamos.");
      return;
    }
    const latestConfig = await loadUserPaymentConfig(paymentConfig);
    setPaymentConfig(latestConfig || {});
    if (!checkConfiguredPaymentMethods(latestConfig)) {
      if (window.confirm('Debes registrar al menos un método de pago antes de solicitar un préstamo.\n\n¿Deseas configurarlos ahora?')) {
        setShowConfigModal(true);
      }
      return;
    }
    const available = getAvailablePaymentMethods(latestConfig);
    const validAccepted = (acceptedMethods || []).filter((m) => available.includes(m));
    if (validAccepted.length === 0) {
      alert("Debes seleccionar al menos un método de pago con datos cargados que aceptas para recibir el préstamo.");
      return;
    }

    const hasBs = validAccepted.includes('Pago Móvil') || validAccepted.includes('Transferencia Bancaria');
    const hasUsd = validAccepted.includes('Efectivo USD');
    if (hasBs && hasUsd) {
      alert("La solicitud de préstamos no puede mezclar métodos de pago en bolívares con métodos de pago en dólares.");
      return;
    }

    const parsedAmount = parseVEAmount(amount);
    if (!parsedAmount || isNaN(parsedAmount) || parsedAmount <= 0) {
      alert("Por favor ingresa un monto válido mayor a 0.");
      return;
    }

    let finalUsd = parsedAmount;
    if (loanCurrency === 'VES') {
      if (!bcvRate || bcvRate <= 0) {
        alert("No se dispone de la tasa oficial del día para convertir el monto en bolívares a dólares.");
        return;
      }
      finalUsd = parsedAmount / bcvRate;
    }

    const roundedUsd = Math.round(finalUsd * 100) / 100;
    if (roundedUsd <= 0) {
      alert("El monto equivalente en dólares debe ser mayor a cero.");
      return;
    }

    setSubmittingLoan(true);
    try {
      await loansApi.createLoan({
        amount_usd: roundedUsd,
        motive,
        estimated_repayment_date: estimatedDate || null,
        accepted_payment_methods: validAccepted,
      });
      setShowModal(false);
      setAmount('');
      setMotive('');
      setEstimatedDate('');
      setAcceptedMethods([]);
      fetchLoans();
    } catch (err) {
      alert("Error: " + (err.message || 'No se pudo crear la solicitud'));
    } finally {
      setSubmittingLoan(false);
    }
  };

  const handleCancelLoan = async (id) => {
    if (!window.confirm("¿Estás seguro de que deseas cancelar esta solicitud?")) return;
    try {
      await loansApi.cancelLoan(id);
      fetchLoans();
    } catch (err) {
      alert("Error: " + (err.message || 'No se pudo cancelar'));
    }
  };

  const handlePledgeSubmit = async (e) => {
    e.preventDefault();
    if (!selectedLoan) return;
    const parsed = parseFloat(pledgeAmount);
    if (!parsed || parsed <= 0) {
      alert("Por favor ingresa un monto válido mayor a 0.");
      return;
    }

    const currentTotal = (selectedLoan.amount_pledged || 0) + (selectedLoan.amount_paid || 0) + (selectedLoan.amount_verified || 0);
    const maxAllowed = Math.max(0, selectedLoan.amount_usd - currentTotal);
    if (parsed > maxAllowed) {
      alert(`El monto máximo que falta por fondear es $${maxAllowed.toFixed(2)}.`);
      return;
    }

    setPledging(true);
    try {
      await loansApi.contribute(selectedLoan.id, { amount_usd: parsed });
      setShowPledgeModal(false);
      setSelectedLoan(null);
      setPledgeAmount('');
      alert("¡Gracias! Tu promesa de aporte ha sido registrada con éxito.");
      fetchLoans();
    } catch (err) {
      alert("Error: " + (err.message || 'No se pudo registrar el aporte'));
    } finally {
      setPledging(false);
    }
  };

  const handleOpenNotify = (c, loan) => {
    if (!hasConfiguredPaymentMethods()) {
      if (window.confirm("Debes cargar por lo menos un dato de pago antes de notificar pagos.\n\n¿Deseas configurarlos ahora?")) {
        handleOpenConfig();
      }
      return;
    }
    setSelectedContrib(c);
    setSelectedLoan(loan);
    setNotifyMethod('Pago Móvil');
    setReferenceText('');
    setReceiptFile(null);
    setReceiptPreview(null);
    setShowNotifyModal(true);
  };

  const handleSubmitNotify = async (e) => {
    e.preventDefault();
    if (!selectedContrib) return;
    if (!notifyMethod) {
      alert("Debes seleccionar el método de pago.");
      return;
    }

    const isEfectivoUsd = notifyMethod === 'Efectivo USD';
    let refToSave = referenceText.trim();
    if (isEfectivoUsd) {
      const cashSummary = formatCashPaymentSummary(cashPayroll, cashSerials, cashDeliveryNote);
      refToSave = refToSave || cashSummary.shortRef;
      if (cashSummary.fullNote && !refToSave.includes(cashSummary.fullNote)) {
        refToSave = `${refToSave} [${cashSummary.fullNote}]`;
      }
    }

    if (!refToSave && !receiptFile) {
      alert("Por favor ingresa el número de referencia del pago o desglose de efectivo.");
      return;
    }

    setNotifying(true);
    try {
      let finalReceiptUrl = null;
      if (receiptFile) {
        const uploadRes = await loansApi.uploadFile(receiptFile);
        finalReceiptUrl = uploadRes.url;
      }

      await loansApi.notifyPayment(selectedContrib.id, {
        payment_method: notifyMethod,
        reference_text: refToSave || undefined,
        receipt_url: finalReceiptUrl || undefined
      });
      setShowNotifyModal(false);
      setSelectedContrib(null);
      setSelectedLoan(null);
      setReferenceText('');
      setCashPayroll({});
      setCashSerials('');
      setCashDeliveryNote('');
      setReceiptFile(null);
      setReceiptPreview(null);
      alert("¡Pago notificado exitosamente! El solicitante verificará la recepción del dinero.");
      fetchLoans();
    } catch (err) {
      alert("Error al notificar pago: " + (err.message || 'Error desconocido'));
    } finally {
      setNotifying(false);
    }
  };

  const handleCancelContrib = async (contribId) => {
    if (!window.confirm("¿Seguro que deseas cancelar esta promesa de aporte?")) return;
    try {
      await loansApi.cancelContribution(contribId);
      alert("Promesa de aporte cancelada.");
      fetchLoans();
    } catch (err) {
      alert("Error al cancelar aporte: " + (err.message || 'Error desconocido'));
    }
  };

  const handleVerifyPayment = async (contribId) => {
    if (!window.confirm("¿Confirmas que recibiste el dinero de este pago?")) return;
    try {
      await loansApi.verifyPayment(contribId);
      alert("¡Pago validado exitosamente!");
      fetchLoans();
    } catch (err) {
      alert("Error al validar pago: " + (err.message || 'Error desconocido'));
    }
  };

  const handleOpenRepay = (c, loan) => {
    if (!hasConfiguredPaymentMethods()) {
      if (window.confirm("Debes cargar por lo menos un dato de pago antes de devolver un préstamo.\n\n¿Deseas configurarlos ahora?")) {
        handleOpenConfig();
      }
      return;
    }
    setSelectedRepayContrib(c);
    setSelectedLoan(loan);
    setRepayAmount(String(c.amount_usd || ''));
    
    // Regla: Las devoluciones de dólares en efectivo deben ser en dólares en efectivo
    const isCashOriginal = isContribInCashUsd(c, loan);
    if (isCashOriginal) {
      setRepayMethod('Efectivo USD');
    } else {
      let defaultMethod = 'Pago Móvil';
      if (c.funder_payment_methods_json) {
        try {
          const methods = Object.keys(JSON.parse(c.funder_payment_methods_json));
          if (methods.includes('Pago Móvil')) defaultMethod = 'Pago Móvil';
          else if (methods.includes('Transferencia Bancaria')) defaultMethod = 'Transferencia Bancaria';
        } catch (_) {}
      }
      setRepayMethod(defaultMethod);
    }
    setRepayReference('');
    setRepayReceiptFile(null);
    setRepayReceiptPreview(null);
    setShowRepayModal(true);
  };

  const handleSubmitRepay = async (e) => {
    e.preventDefault();
    if (!selectedRepayContrib) return;
    if (!repayMethod || !repayAmount) {
      alert("Debes elegir el método de pago y el monto a devolver.");
      return;
    }
    const isCashOriginal = isContribInCashUsd(selectedRepayContrib, selectedLoan);
    if (isCashOriginal && repayMethod !== 'Efectivo USD') {
      alert("Las devoluciones de aportes en dólares en efectivo deben ser en dólares en efectivo.");
      return;
    }
    if (!isCashOriginal && repayMethod === 'Efectivo USD') {
      alert("Las devoluciones de aportes en bolívares deben realizarse mediante Pago Móvil o Transferencia Bancaria.");
      return;
    }
    const parsedAmount = parseFloat(repayAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      alert("Por favor ingresa un monto válido a devolver.");
      return;
    }

    const isEfectivoUsd = repayMethod === 'Efectivo USD';
    let refToSave = repayReference.trim();
    if (isEfectivoUsd) {
      const cashSummary = formatCashPaymentSummary(repayCashPayroll, repayCashSerials, repayCashDeliveryNote);
      refToSave = refToSave || cashSummary.shortRef;
      if (cashSummary.fullNote && !refToSave.includes(cashSummary.fullNote)) {
        refToSave = `${refToSave} [${cashSummary.fullNote}]`;
      }
    }

    setRepaying(true);
    try {
      let finalReceiptUrl = null;
      if (repayReceiptFile) {
        const uploadRes = await loansApi.uploadFile(repayReceiptFile);
        finalReceiptUrl = uploadRes.url;
      }

      await loansApi.notifyRepayment(selectedRepayContrib.id, {
        amount_usd: parsedAmount,
        payment_method: repayMethod,
        reference_text: refToSave || undefined,
        receipt_url: finalReceiptUrl || undefined
      });
      setShowRepayModal(false);
      setSelectedRepayContrib(null);
      setSelectedLoan(null);
      setRepayAmount('');
      setRepayReference('');
      setRepayCashPayroll({});
      setRepayCashSerials('');
      setRepayCashDeliveryNote('');
      setRepayReceiptFile(null);
      setRepayReceiptPreview(null);
      alert("¡Devolución notificada! El aportante validará la recepción.");
      fetchLoans();
    } catch (err) {
      alert("Error al reportar devolución: " + (err.message || 'Error desconocido'));
    } finally {
      setRepaying(false);
    }
  };

  const handleVerifyRepayment = async (repayId) => {
    if (!window.confirm("¿Confirmas que recibiste la devolución del dinero?")) return;
    try {
      await loansApi.verifyRepayment(repayId);
      alert("¡Devolución validada con éxito!");
      fetchLoans();
    } catch (err) {
      alert("Error al validar devolución: " + (err.message || 'Error desconocido'));
    }
  };

  const userFullName = `${user?.first_name || ''} ${user?.last_name || ''}`.trim().toLowerCase();

  const displayedLoans = loans.filter((loan) => {
    if (filter === 'active') {
      return loan.status !== 'repaid' && loan.status !== 'cancelled';
    } else {
      return loan.status === 'repaid' || loan.status === 'cancelled';
    }
  });

  return (
    <div className="glass-panel page-panel animate-fade-in" style={{ padding: '1.25rem 1rem' }}>
      {/* Header homologado con Android */}
      <div style={{
        paddingBottom: '0.7rem',
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        marginBottom: '0.7rem',
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
          marginBottom: '0.35rem',
        }}>
          <h1 style={{
            fontSize: '1.55rem',
            fontWeight: '700',
            color: '#f8fafc',
            margin: 0,
          }}>
            Préstamos
          </h1>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button
              type="button"
              onClick={async () => {
                setLoading(true);
                await fetchLoans();
                await fetchPaymentConfig();
              }}
              title="Refrescar préstamos"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                color: '#f8fafc',
                borderRadius: '8px',
                padding: '6px 10px',
                fontSize: '0.85rem',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              🔄
            </button>
            <button
              type="button"
              onClick={handleOpenConfig}
              style={{
                backgroundColor: 'transparent',
                border: '1px solid var(--accent-primary)',
                color: 'var(--accent-primary)',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '0.85rem',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              ⚙️ Datos
            </button>
            <button
              type="button"
              onClick={handleOpenLoanRequest}
              style={{
                backgroundColor: 'var(--accent-primary)',
                border: 'none',
                color: '#ffffff',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '0.85rem',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              Pedir
            </button>
          </div>
        </div>

        {bcvRate && (
          <div style={{ fontSize: '0.875rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span>🏦</span>
            <span>Tasa BCV: {bcvRate} Bs/USD</span>
          </div>
        )}
      </div>

      {/* Subtabs Vigentes / Historial homologadas con Android */}
      <div style={{
        display: 'flex',
        gap: '1.25rem',
        borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
        marginBottom: '0.9rem',
      }}>
        <button
          type="button"
          onClick={() => setFilter('active')}
          style={{
            background: 'transparent',
            border: 'none',
            borderBottom: filter === 'active' ? '2px solid var(--accent-primary)' : '2px solid transparent',
            color: filter === 'active' ? 'var(--accent-primary)' : '#94a3b8',
            fontWeight: '700',
            fontSize: '0.95rem',
            padding: '0.4rem 0.2rem',
            cursor: 'pointer',
          }}
        >
          Vigentes
        </button>
        <button
          type="button"
          onClick={() => setFilter('history')}
          style={{
            background: 'transparent',
            border: 'none',
            borderBottom: filter === 'history' ? '2px solid var(--accent-primary)' : '2px solid transparent',
            color: filter === 'history' ? 'var(--accent-primary)' : '#94a3b8',
            fontWeight: '700',
            fontSize: '0.95rem',
            padding: '0.4rem 0.2rem',
            cursor: 'pointer',
          }}
        >
          Historial
        </button>
      </div>

      {/* Alerta si no tiene métodos de pago configurados */}
      {!hasConfiguredPaymentMethods() && (
        <div
          onClick={handleOpenConfig}
          style={{
            backgroundColor: 'rgba(234, 179, 8, 0.15)',
            border: '1px solid rgba(234, 179, 8, 0.4)',
            borderRadius: '8px',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            color: '#fde047',
            fontSize: '0.85rem',
            fontWeight: '500',
          }}
        >
          <span>⚠️ Configura tus datos de pago para poder recibir y notificar pagos.</span>
          <span style={{ textDecoration: 'underline', fontWeight: '700' }}>Configurar</span>
        </div>
      )}

      {(isOffline || connectionError) && displayedLoans.length > 0 && (
        <OfflineNoticeBanner
          message="Sin conexión de red · Mostrando préstamos guardados"
          onRetry={fetchLoans}
        />
      )}

      {error && <div className="p-4 bg-red-100 text-red-700 rounded-md mb-4">{error}</div>}

      {loading ? (
        <div className="flex justify-center items-center" style={{ minHeight: '12rem' }}><div className="loader" /></div>
      ) : (
        <div>
          {displayedLoans.length === 0 ? (
            (isOffline || connectionError) ? (
              <OfflineEmptyState
                title="Sin conexión de red"
                message="No se pudieron cargar los datos de la mutual ni los préstamos. Tus datos están seguros y no se han eliminado. Por favor, intenta de nuevo cuando tengas conexión."
                onRetry={fetchLoans}
              />
            ) : (
              <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#94a3b8', fontSize: '1rem' }}>
                No hay préstamos para esta vista
              </div>
            )
          ) : (
            <div className="dashboard-grid">
              {displayedLoans.map(loan => {
                const totalContributed = (loan.amount_pledged || 0) + (loan.amount_paid || 0) + (loan.amount_verified || 0);
                const percentage = loan.amount_usd > 0 ? Math.min(100, Math.round((totalContributed / loan.amount_usd) * 100)) : 0;
                const isFullyFunded = loan.status === 'funded' || percentage >= 100;
                const isMine = user && (
                  String(user.id) === String(loan.requester_id) ||
                  (userFullName && (loan.requester_name || '').trim().toLowerCase() === userFullName)
                );

                let statusLabel = loan.status;
                if (loan.status === 'pending') statusLabel = 'Buscando fondeo';
                if (loan.status === 'partial') statusLabel = `${percentage}% Fondeado`;
                if (loan.status === 'funded') statusLabel = percentage < 100 ? `${percentage}% Fondeado` : '100% Fondeado';
                if (loan.status === 'repaid') statusLabel = 'Saldado ✅';
                if (loan.status === 'cancelled') statusLabel = 'Cancelado';

                const acceptedMethods = (() => {
                  try {
                    if (Array.isArray(loan.accepted_payment_methods)) return loan.accepted_payment_methods;
                    if (typeof loan.accepted_payment_methods === 'string' && loan.accepted_payment_methods.trim()) {
                      return JSON.parse(loan.accepted_payment_methods);
                    }
                  } catch (_) {}
                  return [];
                })();

                return (
                  <div
                    key={loan.id}
                    className="glass-card flex flex-col justify-between"
                    style={{
                      padding: '1rem',
                      gap: '0.85rem',
                      backgroundColor: 'var(--bg-secondary)',
                      border: '1px solid var(--card-border)',
                      borderRadius: '16px',
                    }}
                  >
                    <div>
                      <div className="flex justify-between items-center" style={{ marginBottom: '0.65rem' }}>
                        <span
                          className={`badge ${isFullyFunded ? 'badge-green' : 'badge-blue'}`}
                          style={{
                            textTransform: 'none',
                            letterSpacing: '0.01em',
                            fontSize: '0.74rem',
                            padding: '3px 10px',
                            fontWeight: 600,
                          }}
                        >
                          {statusLabel}
                        </span>
                        <span style={{ fontSize: '1.4rem', fontWeight: 700, color: '#f8fafc' }}>${loan.amount_usd}</span>
                      </div>
                      <h3 style={{ fontSize: '1.05rem', fontWeight: '700', color: '#f8fafc', marginBottom: '0.2rem' }}>{loan.requester_name}</h3>
                      <p className="text-secondary" style={{ fontSize: '0.88rem', lineHeight: '1.4' }}>{loan.motive}</p>
                      
                      {loan.estimated_repayment_date && (
                        <p style={{ color: '#818cf8', marginTop: '0.5rem', fontSize: '0.82rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          <span style={{ fontSize: '0.95rem' }}>📅</span> Lo paga el: {String(loan.estimated_repayment_date).slice(0, 10)}
                        </p>
                      )}

                      {acceptedMethods.length > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.45rem', fontSize: '0.78rem', color: '#94a3b8' }}>
                          <span>Acepta:</span>
                          {acceptedMethods.map((m) => (
                            <span
                              key={m}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem',
                                padding: '2px 8px',
                                borderRadius: '8px',
                                border: '1px solid rgba(56, 189, 248, 0.35)',
                                backgroundColor: 'rgba(56, 189, 248, 0.08)',
                                color: '#38bdf8',
                                fontWeight: 600,
                                fontSize: '0.75rem',
                              }}
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Resumen de aportes */}
                      <div style={{ marginTop: '0.65rem', padding: '0.65rem 0.8rem', backgroundColor: 'var(--bg-primary)', borderRadius: '10px', fontSize: '0.82rem', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#e2e8f0' }}>
                          <span>📢</span>
                          <span>Prometido: <strong>${loan.amount_pledged || 0}</strong></span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#e2e8f0' }}>
                          <span>💸</span>
                          <span>Pagado: <strong>${loan.amount_paid || 0}</strong></span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#e2e8f0' }}>
                          <span>✅</span>
                          <span>Validado: <strong>${loan.amount_verified || 0}</strong></span>
                        </div>
                      </div>

                      {/* Lista de aportes en curso (Homologado con Android) */}
                      {loan.contributions && loan.contributions.length > 0 && (
                        <div style={{ marginTop: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                          <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Aportes en curso ({loan.contributions.length}):
                          </span>
                          {loan.contributions.map((c) => {
                            const funderFullName = (c.funder_name || '').trim().toLowerCase();
                            const isMyContrib = user && (
                              String(user.id) === String(c.funder_id) ||
                              (userFullName && funderFullName && userFullName === funderFullName) ||
                              (user.email && c.funder_email && user.email.toLowerCase() === c.funder_email.toLowerCase())
                            );

                            return (
                              <div
                                key={c.id}
                                style={{
                                  background: 'rgba(15, 23, 42, 0.7)',
                                  border: '1px solid rgba(255, 255, 255, 0.08)',
                                  borderRadius: '8px',
                                  padding: '0.75rem',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '0.4rem',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <strong style={{ fontSize: '0.875rem', color: '#f8fafc' }}>
                                    {c.funder_name} — ${c.amount_usd}
                                  </strong>
                                  <span
                                    style={{
                                      fontSize: '0.725rem',
                                      padding: '2px 8px',
                                      borderRadius: '12px',
                                      fontWeight: '600',
                                      backgroundColor:
                                        c.status === 'verified' ? 'rgba(16, 185, 129, 0.2)' :
                                        c.status === 'paid' ? 'rgba(234, 179, 8, 0.2)' :
                                        c.status === 'repaid' ? 'rgba(16, 185, 129, 0.2)' :
                                        'rgba(59, 130, 246, 0.2)',
                                      color:
                                        c.status === 'verified' ? '#34d399' :
                                        c.status === 'paid' ? '#fde047' :
                                        c.status === 'repaid' ? '#34d399' :
                                        '#93c5fd',
                                    }}
                                  >
                                    {c.status === 'pledged' ? '⏳ Prometido (Por pagar)' :
                                     c.status === 'paid' ? '🟡 Pagado (Por validar)' :
                                     c.status === 'verified' ? '✅ Validado' :
                                     c.status === 'repay_notified' ? '🔄 Devolución en validación' :
                                     c.status === 'repaid' ? '🎉 Devuelto' : c.status}
                                  </span>
                                </div>

                                {c.payment_method && (
                                  <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                                    Vía {c.payment_method} {c.reference_text ? `• Ref: ${c.reference_text}` : ''}
                                  </span>
                                )}

                                {c.receipt_url && (
                                  <button
                                    type="button"
                                    onClick={() => openReceiptViewer(c.receipt_url, `Comprobante de Aporte - ${c.funder_name}`, {
                                      method: c.payment_method,
                                      reference: c.reference_text,
                                      amount: `$${c.amount_usd}`
                                    })}
                                    style={{
                                      backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                      border: '1px solid rgba(59, 130, 246, 0.3)',
                                      color: '#60a5fa',
                                      borderRadius: '6px',
                                      padding: '4px 10px',
                                      fontSize: '0.75rem',
                                      fontWeight: '600',
                                      cursor: 'pointer',
                                      alignSelf: 'flex-start',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      marginTop: '2px'
                                    }}
                                  >
                                    🧾 Ver comprobante de aporte
                                  </button>
                                )}

                                {/* Devoluciones registradas */}
                                {c.repayments && c.repayments.length > 0 && (
                                  <div style={{ borderTop: '1px dashed rgba(255,255,255,0.1)', paddingTop: '0.35rem', marginTop: '0.2rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                    {c.repayments.map((r) => (
                                      <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', flexWrap: 'wrap', gap: '4px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                          <span style={{ color: '#cbd5e1' }}>↪ Devolución de ${r.amount_usd} ({r.payment_method || 'Pago Móvil'})</span>
                                          {r.receipt_url && (
                                            <button
                                              type="button"
                                              onClick={() => openReceiptViewer(r.receipt_url, 'Comprobante de Devolución', {
                                                method: r.payment_method,
                                                reference: r.reference_text,
                                                amount: `$${r.amount_usd}`
                                              })}
                                              style={{
                                                backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                                border: '1px solid rgba(59, 130, 246, 0.3)',
                                                color: '#60a5fa',
                                                borderRadius: '4px',
                                                padding: '2px 8px',
                                                fontSize: '0.7rem',
                                                fontWeight: '600',
                                                cursor: 'pointer',
                                              }}
                                            >
                                              🧾 Ver
                                            </button>
                                          )}
                                        </div>
                                        {isMyContrib && r.status === 'paid' && (
                                          <button
                                            type="button"
                                            onClick={() => handleVerifyRepayment(r.id)}
                                            style={{
                                              backgroundColor: '#10b981',
                                              border: 'none',
                                              color: '#fff',
                                              borderRadius: '4px',
                                              padding: '3px 8px',
                                              fontSize: '0.7rem',
                                              fontWeight: '600',
                                              cursor: 'pointer'
                                            }}
                                          >
                                            Validar Devolución
                                          </button>
                                        )}
                                        {r.status === 'verified' && (
                                          <span style={{ color: '#34d399', fontWeight: '600' }}>✓ Validada</span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Acciones del aporte */}
                                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                                  {isMyContrib && c.status === 'pledged' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleCancelContrib(c.id)}
                                        title="Cancelar promesa"
                                        style={{
                                          backgroundColor: 'rgba(239, 68, 68, 0.15)',
                                          border: '1px solid rgba(239, 68, 68, 0.4)',
                                          color: '#f87171',
                                          borderRadius: '6px',
                                          padding: '6px 10px',
                                          fontSize: '0.75rem',
                                          fontWeight: '700',
                                          cursor: 'pointer',
                                        }}
                                      >
                                        ❌
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenNotify(c, loan)}
                                        style={{
                                          backgroundColor: '#2563eb',
                                          border: 'none',
                                          color: '#ffffff',
                                          borderRadius: '6px',
                                          padding: '6px 14px',
                                          fontSize: '0.8rem',
                                          fontWeight: '600',
                                          cursor: 'pointer',
                                          boxShadow: '0 2px 8px rgba(37, 99, 235, 0.4)',
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px'
                                        }}
                                      >
                                        💸 Notificar Pago
                                      </button>
                                    </>
                                  )}

                                  {isMine && c.status === 'paid' && (
                                    <button
                                      type="button"
                                      onClick={() => handleVerifyPayment(c.id)}
                                      style={{
                                        backgroundColor: '#10b981',
                                        border: 'none',
                                        color: '#ffffff',
                                        borderRadius: '6px',
                                        padding: '6px 14px',
                                        fontSize: '0.8rem',
                                        fontWeight: '600',
                                        cursor: 'pointer',
                                        boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)',
                                      }}
                                    >
                                      ✅ Validar Pago
                                    </button>
                                  )}

                                  {isMine && c.status === 'verified' && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRepay(c, loan)}
                                      style={{
                                        backgroundColor: '#f59e0b',
                                        border: 'none',
                                        color: '#ffffff',
                                        borderRadius: '6px',
                                        padding: '6px 14px',
                                        fontSize: '0.8rem',
                                        fontWeight: '600',
                                        cursor: 'pointer',
                                        boxShadow: '0 2px 8px rgba(245, 158, 11, 0.4)',
                                      }}
                                    >
                                      🔄 Devolver Dinero
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    
                    <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: '1.25rem', marginTop: 'auto' }}>
                      {isMine ? (
                         loan.status !== 'repaid' &&
                         loan.status !== 'cancelled' &&
                         (loan.amount_paid || 0) === 0 &&
                         (loan.amount_verified || 0) === 0 &&
                         !(loan.contributions || []).some(c => ['paid', 'verified', 'repay_notified', 'repaid'].includes(c.status)) ? (
                           <button className="w-full btn btn-danger" onClick={() => handleCancelLoan(loan.id)}>
                             Cancelar Solicitud
                           </button>
                         ) : (
                           <div style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                             Tu solicitud {loan.status === 'repaid' ? 'está saldada' : isFullyFunded ? 'está 100% fondeada' : 'recibiendo aportes'}
                           </div>
                         )
                      ) : (
                        !isFullyFunded && loan.status !== 'repaid' && loan.status !== 'cancelled' ? (
                          <button 
                            className="w-full btn btn-primary" 
                            onClick={() => {
                              setSelectedLoan(loan);
                              setPledgeAmount('');
                              setShowPledgeModal(true);
                            }}
                          >
                            Aportar a este préstamo
                          </button>
                        ) : (
                          <div style={{ textAlign: 'center', color: '#4ade80', fontSize: '0.9rem', fontWeight: '600' }}>
                            {loan.status === 'repaid' ? 'Préstamo Saldado ✅' : 'Fondeo Completado (100%)'}
                          </div>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal para Solicitar Préstamo (Portal Z-Index 99999 + Botón X + Backdrop click) */}
      {showModal && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.78)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 99999,
            padding: '12px',
            boxSizing: 'border-box',
          }}
          onClick={() => setShowModal(false)}
        >
          <div
            className="glass-panel animate-slide-up"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '520px',
              padding: '1.5rem',
              maxHeight: 'min(92vh, 680px)',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              position: 'relative',
              borderRadius: '16px',
            }}
          >
            {/* Header con botón X para cerrar siempre accesible */}
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '1rem',
              paddingBottom: '0.75rem',
              borderBottom: '1px solid var(--border-light)',
              flexShrink: 0,
            }}>
              <h2 className="text-gradient" style={{ fontSize: '1.35rem', margin: 0 }}>
                Solicitar Préstamo
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '6px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={handleCreateRequest}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                gap: '1rem',
                paddingRight: '4px',
              }}
            >
              <div style={{
                backgroundColor: 'rgba(0, 0, 0, 0.22)',
                border: '1px solid var(--border-light)',
                borderRadius: '12px',
                padding: '1.1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.85rem'
              }}>
                {/* Selector Toggle [ $ USD | Bs. VES ] con memoria */}
                <div>
                  <label className="form-label" style={{ marginBottom: '0.4rem', display: 'block' }}>Moneda del préstamo</label>
                  <div style={{
                    display: 'flex',
                    backgroundColor: 'rgba(0, 0, 0, 0.3)',
                    borderRadius: '8px',
                    padding: '3px',
                    border: '1px solid var(--border-light)',
                    gap: '4px'
                  }}>
                    <button
                      type="button"
                      onClick={() => handleToggleCurrency('USD')}
                      style={{
                        flex: 1,
                        padding: '0.5rem 0.75rem',
                        borderRadius: '6px',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        fontWeight: loanCurrency === 'USD' ? 700 : 500,
                        backgroundColor: loanCurrency === 'USD' ? 'var(--accent-primary)' : 'transparent',
                        color: loanCurrency === 'USD' ? '#ffffff' : 'var(--text-secondary)',
                        transition: 'all 0.2s ease',
                      }}
                    >
                      $ USD (Dólares)
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleCurrency('VES')}
                      style={{
                        flex: 1,
                        padding: '0.5rem 0.75rem',
                        borderRadius: '6px',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        fontWeight: loanCurrency === 'VES' ? 700 : 500,
                        backgroundColor: loanCurrency === 'VES' ? 'var(--accent-primary)' : 'transparent',
                        color: loanCurrency === 'VES' ? '#ffffff' : 'var(--text-secondary)',
                        transition: 'all 0.2s ease',
                      }}
                    >
                      Bs. VES (Bolívares)
                    </button>
                  </div>
                </div>

                {/* Campo de Entrada Único */}
                <div className="form-group" style={{ margin: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                    <label className="form-label" style={{ margin: 0 }}>
                      {loanCurrency === 'USD' ? 'Monto a solicitar en Dólares' : 'Monto a solicitar en Bolívares'}
                    </label>
                    <span style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.15)',
                      border: '1px solid rgba(16, 185, 129, 0.4)',
                      color: 'var(--accent-primary)',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '6px'
                    }}>
                      {loanCurrency === 'USD' ? 'USD ($)' : 'Bs. (VES)'}
                    </span>
                  </div>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <span style={{ position: 'absolute', left: '12px', color: '#94a3b8', fontWeight: 700, fontSize: '0.95rem' }}>
                      {loanCurrency === 'USD' ? '$' : 'Bs.'}
                    </span>
                    <input 
                      type="text" 
                      className="form-input"
                      style={{ paddingLeft: loanCurrency === 'USD' ? '2rem' : '2.6rem' }}
                      value={amount}
                      onChange={e => setAmount(e.target.value)}
                      onBlur={handleAmountBlur}
                      placeholder={loanCurrency === 'USD' ? "Ej: 50,00" : "Ej: 2.710,00"}
                      required 
                    />
                  </div>
                </div>

                {/* Tarjeta de Contravalor Dinámico */}
                <div style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.25)',
                  border: '1px solid var(--border-light)',
                  borderRadius: '10px',
                  padding: '0.75rem 0.9rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.2rem'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                      {loanCurrency === 'USD' ? 'Equivalente en Bolívares:' : 'Equivalente en Dólares:'}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Tasa: {bcvRate ? `${formatVE(bcvRate)} Bs/USD` : 'Consultando...'}
                    </span>
                  </div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {loanCurrency === 'USD'
                      ? `≈ Bs. ${countervalueBs !== null ? formatVE(countervalueBs) : '0,00'}`
                      : `≈ $ ${countervalueUsd !== null ? formatVE(countervalueUsd) : '0,00'} USD`
                    }
                  </div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    {loanCurrency === 'USD'
                      ? '💡 Contravalor dinámico calculado a la tasa oficial del día.'
                      : '💡 El préstamo se registrará por su equivalente en USD a la tasa del día.'}
                  </span>
                </div>
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Fecha estimada de pago</label>
                <input 
                  type="date" 
                  className="form-input"
                  value={estimatedDate}
                  onChange={e => setEstimatedDate(e.target.value)}
                  required
                />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Motivo</label>
                <textarea 
                  className="form-input"
                  value={motive}
                  onChange={e => setMotive(e.target.value)}
                  required
                  rows="3"
                  placeholder="Ej: Para completar las medicinas del mes"
                  style={{ resize: 'none' }}
                ></textarea>
              </div>

              <div>
                <label className="form-label" style={{ marginBottom: '0.4rem', display: 'block' }}>
                  Métodos de Pago que Aceptas para Recibir el Préstamo *
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {['Pago Móvil', 'Transferencia Bancaria', 'Efectivo USD'].map((m) => {
                    const isConfigured = getAvailablePaymentMethods(paymentConfig).includes(m);
                    const isSelected = acceptedMethods.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleLoanMethod(m)}
                        title={!isConfigured ? `Debes configurar tus datos de ${m} primero` : ''}
                        style={{
                          padding: '7px 12px',
                          borderRadius: '8px',
                          border: isSelected
                            ? '1.5px solid #10b981'
                            : isConfigured
                              ? '1px solid var(--border-light)'
                              : '1px dashed #64748b',
                          backgroundColor: isSelected
                            ? 'rgba(16, 185, 129, 0.22)'
                            : isConfigured
                              ? 'rgba(255, 255, 255, 0.05)'
                              : 'rgba(0, 0, 0, 0.35)',
                          color: isSelected
                            ? '#34d399'
                            : isConfigured
                              ? '#e2e8f0'
                              : '#94a3b8',
                          fontSize: '0.82rem',
                          fontWeight: '600',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          opacity: isConfigured ? 1 : 0.65,
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {isSelected ? '✓ ' : isConfigured ? '+ ' : '⚙️ '}
                        {m}
                        {!isConfigured && (
                          <span style={{ fontSize: '0.7rem', color: '#f59e0b', fontWeight: '500' }}>
                            (Sin datos)
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {acceptedMethods.length === 0 ? (
                  <p style={{ color: '#ef4444', fontSize: '0.78rem', margin: '6px 0 0 0', fontWeight: '500' }}>
                    ⚠️ Debes seleccionar al menos un método de pago configurado.
                  </p>
                ) : (
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
                    Los miembros verán tus datos correspondientes a estos métodos para transferirte el dinero.
                  </span>
                )}
              </div>
              
              {/* Footer fijado siempre visible */}
              <div
                className="flex justify-between items-center mt-4 pt-3"
                style={{
                  borderTop: '1px solid var(--border-light)',
                  flexShrink: 0,
                  gap: '10px',
                }}
              >
                <button 
                  type="button" 
                  onClick={() => setShowModal(false)}
                  className="btn btn-secondary"
                  style={{ minWidth: '100px' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submittingLoan || acceptedMethods.length === 0}
                  style={{
                    backgroundColor: acceptedMethods.length === 0 ? '#475569' : undefined,
                    cursor: acceptedMethods.length === 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {submittingLoan ? 'Enviando...' : 'Enviar Solicitud'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal para Prometer Aporte (Web / iPhone) (Portal Z-Index 99999 + Botón X + Backdrop click) */}
      {showPledgeModal && selectedLoan && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.78)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 99999,
            padding: '12px',
            boxSizing: 'border-box',
          }}
          onClick={() => {
            setShowPledgeModal(false);
            setSelectedLoan(null);
          }}
        >
          <div
            className="glass-panel animate-slide-up"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              padding: '1.5rem',
              maxHeight: 'min(92vh, 600px)',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              position: 'relative',
              borderRadius: '16px',
            }}
          >
            {/* Header con botón X */}
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '0.75rem',
              paddingBottom: '0.75rem',
              borderBottom: '1px solid var(--border-light)',
              flexShrink: 0,
            }}>
              <h2 className="text-gradient" style={{ fontSize: '1.35rem', margin: 0 }}>
                Prometer Aporte 🤝
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowPledgeModal(false);
                  setSelectedLoan(null);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '6px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            <p className="text-secondary" style={{ fontSize: '0.9rem', marginBottom: '0.5rem' }}>
              Vas a aportar al préstamo de: <strong>{selectedLoan.requester_name}</strong>
            </p>
            <p style={{ color: '#38bdf8', fontSize: '0.9rem', fontWeight: '600', marginBottom: '1.25rem' }}>
              Faltan por fondear: ${Math.max(0, selectedLoan.amount_usd - ((selectedLoan.amount_pledged || 0) + (selectedLoan.amount_paid || 0) + (selectedLoan.amount_verified || 0))).toFixed(2)} (de ${selectedLoan.amount_usd} solicitados)
            </p>

            <form
              onSubmit={handlePledgeSubmit}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                gap: '1.25rem',
                paddingRight: '4px',
              }}
            >
              <div className="form-group" style={{ margin: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '0.5rem' }}>
                  <label className="form-label" style={{ margin: 0 }}>Monto a aportar (USD)</label>
                  {(() => {
                    const remainingUsd = Math.max(
                      0,
                      selectedLoan.amount_usd -
                        ((selectedLoan.amount_pledged || 0) +
                          (selectedLoan.amount_paid || 0) +
                          (selectedLoan.amount_verified || 0))
                    );
                    if (remainingUsd <= 0) return null;
                    const remainingStr = remainingUsd.toFixed(2);
                    return (
                      <button
                        type="button"
                        onClick={() => setPledgeAmount(remainingStr)}
                        style={{
                          backgroundColor: 'rgba(56, 189, 248, 0.16)',
                          border: '1px solid rgba(56, 189, 248, 0.45)',
                          color: '#38bdf8',
                          padding: '4px 10px',
                          borderRadius: '8px',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Prometer todo (${remainingStr})
                      </button>
                    );
                  })()}
                </div>
                <input 
                  type="number" 
                  className="form-input"
                  value={pledgeAmount}
                  onChange={e => setPledgeAmount(e.target.value)}
                  placeholder="Ej: 25"
                  required 
                  min="0.01"
                  step="any"
                />
              </div>

              {/* Footer fijado siempre visible */}
              <div
                className="flex justify-between items-center mt-4 pt-3"
                style={{
                  borderTop: '1px solid var(--border-light)',
                  flexShrink: 0,
                  gap: '10px',
                }}
              >
                <button 
                  type="button" 
                  onClick={() => {
                    setShowPledgeModal(false);
                    setSelectedLoan(null);
                  }}
                  className="btn btn-secondary"
                  style={{ minWidth: '100px' }}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={pledging}>
                  {pledging ? 'Guardando...' : 'Prometer Aporte'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Configurar Datos de Pago */}
      <PaymentConfigModal
        visible={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        onSuccess={(newCfg) => {
          setPaymentConfig(newCfg);
          const avail = getAvailablePaymentMethods(newCfg);
          setAcceptedMethods(avail);
        }}
        initialConfig={paymentConfig}
      />

      {/* Modal Notificar Pago (Homologado con Android) */}
      {showNotifyModal && selectedContrib && selectedLoan && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 99999,
            padding: '1rem',
          }}
          onClick={() => setShowNotifyModal(false)}
        >
          <div
            className="modal-scrollable"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: '16px',
              padding: '1.75rem 2rem 1.75rem 1.75rem',
              maxWidth: '30rem',
              width: '100%',
              color: '#f8fafc',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)',
              maxHeight: '90vh',
              overflowY: 'auto',
              scrollbarGutter: 'stable'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '700' }}>Notificar Pago 💸</h3>
                <span style={{ fontSize: '0.85rem', color: '#94a3b8' }}>
                  Aporte de ${selectedContrib.amount_usd} a {selectedLoan.requester_name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowNotifyModal(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Monto en Bolívares */}
            {bcvRate && (
              <div style={{ background: 'rgba(59, 130, 246, 0.12)', border: '1px solid rgba(59, 130, 246, 0.3)', borderRadius: '10px', padding: '0.75rem 1rem', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.8rem', color: '#93c5fd' }}>Monto en Bolívares (Tasa BCV {bcvRate})</span>
                  <span style={{ fontSize: '1.05rem', fontWeight: '700', color: '#38bdf8' }}>
                    {(selectedContrib.amount_usd * parseFloat(bcvRate)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs
                  </span>
                </div>
              </div>
            )}

            {/* Selección de Método */}
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                ¿Cómo transfieres?
              </label>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {['Pago Móvil', 'Transferencia Bancaria', 'Efectivo USD', 'Efectivo Bolívares', 'Binance'].map((m) => {
                  const isDisabled = m !== 'Pago Móvil' && m !== 'Transferencia Bancaria' && m !== 'Efectivo USD';
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        if (isDisabled) {
                          alert('Esta opción de pago aún está en desarrollo.');
                          return;
                        }
                        setNotifyMethod(m);
                      }}
                      style={{
                        backgroundColor: notifyMethod === m ? '#2563eb' : 'rgba(15, 23, 42, 0.6)',
                        border: notifyMethod === m ? '1px solid #3b82f6' : '1px solid rgba(255, 255, 255, 0.1)',
                        color: notifyMethod === m ? '#ffffff' : '#94a3b8',
                        borderRadius: '8px',
                        padding: '6px 12px',
                        fontSize: '0.8rem',
                        fontWeight: '600',
                        cursor: isDisabled ? 'not-allowed' : 'pointer',
                        opacity: isDisabled ? 0.5 : 1,
                      }}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Instrucciones de pago del solicitante */}
            <div style={{ marginBottom: '1rem' }}>
              {(() => {
                let reqConfig = {};
                try {
                  reqConfig = JSON.parse(selectedLoan.requester_payment_methods_json || '{}');
                } catch (_) {}

                if (notifyMethod === 'Pago Móvil') {
                  const pm = reqConfig['Pago Móvil'];
                  if (!pm || !pm.cedula) {
                    return (
                      <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: '8px', padding: '0.75rem', fontSize: '0.8rem', color: '#fde047' }}>
                        ⚠️ El solicitante no configuró datos de Pago Móvil. Por favor coordina directamente con {selectedLoan.requester_name}.
                      </div>
                    );
                  }
                  const safeBanco = getBankLabel(pm.banco);
                  const getPmPrefix = (tipo) => {
                    if (!tipo) return 'V';
                    if (tipo === 'Persona' || tipo === 'V') return 'V';
                    if (tipo === 'Extranjero' || tipo === 'E') return 'E';
                    if (tipo === 'Comercio' || tipo === 'J') return 'J';
                    if (tipo === 'Gubernamental' || tipo === 'G') return 'G';
                    if (tipo === 'Comuna' || tipo === 'C') return 'C';
                    return tipo.replace('-', '') || 'V';
                  };
                  const docPrefix = pm.tipo_doc ? getPmPrefix(pm.tipo_doc) : (pm.cedula?.startsWith('V-') || pm.cedula?.startsWith('J-') ? '' : 'V');
                  const cleanCedula = pm.cedula?.replace(/^[VJEGC]-?/i, '') || '';
                  const safeDoc = `${docPrefix}-${cleanCedula}`;
                  const safeTel = pm.telefono || '';
                  const montoBsStr = bcvRate ? (selectedContrib.amount_usd * parseFloat(bcvRate)).toFixed(2) : '';

                  const copyAllText = `Banco: ${safeBanco} | Documento: ${safeDoc} | Teléfono: ${safeTel}${montoBsStr ? ` | Monto: ${montoBsStr} Bs` : ''}`;

                  return (
                    <div style={{ background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.78rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: '700' }}>
                        Datos de Pago Móvil de {selectedLoan.requester_name}:
                      </span>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Banco</div>
                          <div style={{ fontSize: '0.85rem', color: '#f8fafc', fontWeight: '600' }}>{safeBanco}</div>
                        </div>
                        <button type="button" onClick={() => handleCopy('banco', pm.banco || safeBanco)} style={{ background: 'none', border: 'none', color: copiedField === 'banco' ? '#34d399' : '#60a5fa', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '600' }}>
                          {copiedField === 'banco' ? '✓ Copiado' : 'Copiar'}
                        </button>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Cédula / Documento</div>
                          <div style={{ fontSize: '0.85rem', color: '#f8fafc', fontWeight: '600' }}>{safeDoc}</div>
                        </div>
                        <button type="button" onClick={() => handleCopy('doc', pm.cedula)} style={{ background: 'none', border: 'none', color: copiedField === 'doc' ? '#34d399' : '#60a5fa', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '600' }}>
                          {copiedField === 'doc' ? '✓ Copiado' : 'Copiar'}
                        </button>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Teléfono</div>
                          <div style={{ fontSize: '0.85rem', color: '#f8fafc', fontWeight: '600' }}>{safeTel}</div>
                        </div>
                        <button type="button" onClick={() => handleCopy('tel', safeTel)} style={{ background: 'none', border: 'none', color: copiedField === 'tel' ? '#34d399' : '#60a5fa', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '600' }}>
                          {copiedField === 'tel' ? '✓ Copiado' : 'Copiar'}
                        </button>
                      </div>

                      {montoBsStr && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                          <div>
                            <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Monto exacto</div>
                            <div style={{ fontSize: '0.85rem', color: '#38bdf8', fontWeight: '600' }}>{montoBsStr} Bs</div>
                          </div>
                          <button type="button" onClick={() => handleCopy('monto', montoBsStr)} style={{ background: 'none', border: 'none', color: copiedField === 'monto' ? '#34d399' : '#60a5fa', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '600' }}>
                            {copiedField === 'monto' ? '✓ Copiado' : 'Copiar'}
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => handleCopy('all', copyAllText)}
                        style={{
                          backgroundColor: 'rgba(59, 130, 246, 0.15)',
                          border: '1px solid rgba(59, 130, 246, 0.3)',
                          color: copiedField === 'all' ? '#34d399' : '#60a5fa',
                          borderRadius: '6px',
                          padding: '8px',
                          fontSize: '0.8rem',
                          fontWeight: '700',
                          cursor: 'pointer',
                          marginTop: '0.25rem',
                          textAlign: 'center'
                        }}
                      >
                        {copiedField === 'all' ? '✅ ¡Copiado al portapapeles!' : '📋 Copiar todo para el banco'}
                      </button>
                    </div>
                  );
                }

                if (notifyMethod === 'Transferencia Bancaria') {
                  const tb = reqConfig['Transferencia Bancaria'];
                  if (!tb || !tb.numero_cuenta) {
                    return (
                      <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: '8px', padding: '0.75rem', fontSize: '0.8rem', color: '#fde047' }}>
                        ⚠️ El solicitante no configuró datos de Transferencia Bancaria. Por favor coordina directamente con {selectedLoan.requester_name}.
                      </div>
                    );
                  }
                  const montoBsStr = bcvRate && selectedContrib?.amount_usd ? (selectedContrib.amount_usd * parseFloat(bcvRate)).toFixed(2) : null;
                  return (
                    <BankTransferCard
                      data={tb}
                      montoBs={montoBsStr}
                      recipientName={selectedLoan.requester_name}
                      tasaLabel={bcvRate ? `Tasa BCV: ${bcvRate}` : null}
                    />
                  );
                }

                if (notifyMethod === 'Zelle') {
                  const zelle = reqConfig['Zelle'];
                  const email = typeof zelle === 'object' ? zelle?.email : zelle;
                  if (!email) {
                    return (
                      <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: '8px', padding: '0.75rem', fontSize: '0.8rem', color: '#fde047' }}>
                        ⚠️ El solicitante no configuró cuenta Zelle.
                      </div>
                    );
                  }
                  return (
                    <div style={{ background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.78rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: '700' }}>
                        Cuenta Zelle de {selectedLoan.requester_name}:
                      </span>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                        <div>
                          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Correo / Destinatario</div>
                          <div style={{ fontSize: '0.85rem', color: '#f8fafc', fontWeight: '600' }}>{email}</div>
                        </div>
                        <button type="button" onClick={() => handleCopy('zelle', email)} style={{ background: 'none', border: 'none', color: copiedField === 'zelle' ? '#34d399' : '#60a5fa', cursor: 'pointer', fontSize: '0.75rem', fontWeight: '600' }}>
                          {copiedField === 'zelle' ? '✓ Copiado' : 'Copiar'}
                        </button>
                      </div>
                    </div>
                  );
                }

                if (notifyMethod === 'Efectivo USD') {
                  const usd = reqConfig['Efectivo USD'];
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      <CashDeliveryCard
                        data={usd}
                        montoUsd={selectedContrib?.amount_usd}
                        recipientName={selectedLoan.requester_name}
                      />
                      <CashPayrollInput
                        targetAmount={selectedContrib?.amount_usd || 0}
                        payroll={cashPayroll}
                        onPayrollChange={setCashPayroll}
                        serials={cashSerials}
                        onSerialsChange={setCashSerials}
                        deliveryNote={cashDeliveryNote}
                        onDeliveryNoteChange={setCashDeliveryNote}
                      />
                    </div>
                  );
                }

                return (
                  <div style={{ background: 'rgba(15, 23, 42, 0.8)', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '10px', padding: '0.85rem', fontSize: '0.85rem', color: '#94a3b8' }}>
                    ℹ️ Realiza el pago o entrega acordada y escribe el número de referencia a continuación.
                  </div>
                );
              })()}
            </div>

            {/* Formulario de Notificación */}
            <form onSubmit={handleSubmitNotify} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  Número de Referencia {notifyMethod === 'Efectivo USD' ? '(Opcional)' : '*'}
                </label>
                <input
                  type="text"
                  required={notifyMethod !== 'Efectivo USD'}
                  placeholder={notifyMethod === 'Efectivo USD' ? "Ej. Entrega en mano / acordado" : "Ej. 12345678 (últimos dígitos del comprobante)"}
                  value={referenceText}
                  onChange={(e) => setReferenceText(e.target.value)}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    color: '#f8fafc',
                    fontSize: '0.9rem',
                  }}
                />
              </div>

              {/* Comprobante de pago (Opcional) */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  Comprobante / Captura (Opcional)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setReceiptFile(file);
                      setReceiptPreview(URL.createObjectURL(file));
                    }
                  }}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '0.45rem',
                    color: '#94a3b8',
                    fontSize: '0.8rem',
                  }}
                />
                {receiptPreview && (
                  <div style={{ marginTop: '0.5rem', position: 'relative' }}>
                    <img src={receiptPreview} alt="Comprobante" style={{ maxHeight: '120px', borderRadius: '6px', objectFit: 'contain' }} />
                    <button
                      type="button"
                      onClick={() => { setReceiptFile(null); setReceiptPreview(null); }}
                      style={{ marginLeft: '0.5rem', background: 'none', border: 'none', color: '#ef4444', fontSize: '0.75rem', cursor: 'pointer', fontWeight: '600' }}
                    >
                      🗑️ Quitar
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowNotifyModal(false)}
                  style={{
                    flex: 1,
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '8px',
                    padding: '0.65rem',
                    color: '#f8fafc',
                    fontWeight: '600',
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={notifying}
                  style={{
                    flex: 1,
                    backgroundColor: '#2563eb',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '0.65rem',
                    color: '#ffffff',
                    fontWeight: '600',
                    cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(37, 99, 235, 0.4)',
                  }}
                >
                  {notifying ? 'Notificando...' : 'Confirmar Pago'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Devolver Dinero (Repay) */}
      {showRepayModal && selectedRepayContrib && selectedLoan && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 99999,
            padding: '1rem',
          }}
          onClick={() => setShowRepayModal(false)}
        >
          <div
            className="modal-scrollable"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: '16px',
              padding: '1.75rem 2rem 1.75rem 1.75rem',
              maxWidth: '30rem',
              width: '100%',
              color: '#f8fafc',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)',
              maxHeight: '90vh',
              overflowY: 'auto',
              scrollbarGutter: 'stable'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '700' }}>Devolver Dinero</h3>
              <button
                type="button"
                onClick={() => setShowRepayModal(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Acreedor y Monto Original */}
            <div style={{ marginBottom: '1rem', padding: '0.75rem 1rem', backgroundColor: 'rgba(0, 0, 0, 0.25)', borderRadius: '10px', border: '1px solid rgba(255, 255, 255, 0.08)' }}>
              <div style={{ color: '#f8fafc', fontSize: '0.95rem' }}>
                Acreedor: <strong style={{ color: '#ffffff' }}>{selectedRepayContrib.funder_name}</strong>
              </div>
              <div style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: '3px' }}>
                Monto original: ${selectedRepayContrib.amount_usd}
              </div>
            </div>

            {(() => {
              const isCashOriginal = isContribInCashUsd(selectedRepayContrib, selectedLoan);
              if (isCashOriginal) {
                return (
                  <div style={{ marginBottom: '1rem', padding: '0.75rem 1rem', backgroundColor: 'rgba(16, 185, 129, 0.15)', border: '1px solid #10b981', borderRadius: '10px' }}>
                    <div style={{ color: '#34d399', fontSize: '0.9rem', fontWeight: '700' }}>
                      💵 Devolución en Efectivo USD
                    </div>
                    <div style={{ color: '#cbd5e1', fontSize: '0.8rem', marginTop: '2px' }}>
                      El aporte original fue en dólares en efectivo. La devolución debe entregarse en dólares en efectivo.
                    </div>
                  </div>
                );
              }
              return null;
            })()}

            <form onSubmit={handleSubmitRepay} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Monto a devolver (USD) */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  Monto a devolver (USD)
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="Ej. 10"
                  value={repayAmount}
                  onChange={(e) => setRepayAmount(e.target.value)}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    color: '#f8fafc',
                    fontSize: '0.95rem',
                  }}
                />
              </div>

              {/* ¿Cómo transfieres? */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  ¿Cómo transfieres?
                </label>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {(() => {
                    const isCashOriginal = isContribInCashUsd(selectedRepayContrib, selectedLoan);
                    let availableMethods = [];
                    if (selectedRepayContrib.funder_payment_methods_json) {
                      try {
                        const parsed = JSON.parse(selectedRepayContrib.funder_payment_methods_json);
                        availableMethods = Object.keys(parsed);
                      } catch (_) {}
                    }
                    if (isCashOriginal) {
                      availableMethods = ['Efectivo USD'];
                    } else {
                      availableMethods = availableMethods.filter(m => m === 'Pago Móvil' || m === 'Transferencia Bancaria');
                      if (availableMethods.length === 0) {
                        availableMethods = ['Pago Móvil', 'Transferencia Bancaria'];
                      }
                    }
                    return availableMethods.map((m) => {
                      const isSelected = repayMethod === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setRepayMethod(m)}
                          style={{
                            backgroundColor: isSelected ? '#2563eb' : 'rgba(15, 23, 42, 0.6)',
                            border: isSelected ? '1px solid #3b82f6' : '1px solid rgba(255, 255, 255, 0.1)',
                            color: isSelected ? '#ffffff' : '#94a3b8',
                            borderRadius: '20px',
                            padding: '6px 16px',
                            fontSize: '0.85rem',
                            fontWeight: '600',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          {m}
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>

              {/* Instrucciones de pago del acreedor */}
              {repayMethod && (
                <div>
                  {(() => {
                    let funderConfig = {};
                    try {
                      funderConfig = JSON.parse(selectedRepayContrib.funder_payment_methods_json || '{}');
                    } catch (_) {}

                    const config = funderConfig[repayMethod] || (repayMethod === 'Efectivo USD' ? { lugar: 'Entrega acordada en persona' } : null);

                    if (!config) {
                      return (
                        <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: '10px', padding: '0.85rem', fontSize: '0.85rem', color: '#fde047' }}>
                          ⚠️ El acreedor no configuró datos para {repayMethod}. Por favor coordina directamente con {selectedRepayContrib.funder_name}.
                        </div>
                      );
                    }

                    if (repayMethod === 'Pago Móvil' && typeof config === 'object') {
                      const getPrefix = (tipo) => {
                        if (!tipo) return 'V';
                        if (tipo === 'Persona' || tipo === 'V') return 'V';
                        if (tipo === 'Extranjero' || tipo === 'E') return 'E';
                        if (tipo === 'Comercio' || tipo === 'J') return 'J';
                        if (tipo === 'Gubernamental' || tipo === 'G') return 'G';
                        if (tipo === 'Comuna' || tipo === 'C') return 'C';
                        return tipo.replace('-', '') || 'V';
                      };
                      const docPrefix = config.tipo_doc ? getPrefix(config.tipo_doc) : (config.cedula?.startsWith('V-') || config.cedula?.startsWith('J-') ? '' : 'V');
                      const cleanCedula = config.cedula?.replace(/^[VJEGC]-?/i, '') || '';
                      const safeDoc = `${docPrefix}-${cleanCedula}`;
                      const safeBanco = getBankLabel(config.banco);
                      const safeTelefono = config.telefono || '';
                      const parsedMonto = parseFloat(repayAmount);
                      const montoBs = bcvRate && !isNaN(parsedMonto) && parsedMonto > 0 
                        ? (parsedMonto * parseFloat(bcvRate)).toFixed(2) 
                        : null;
                      const montoBsFormatted = montoBs 
                        ? parseFloat(montoBs).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                        : null;
                      const copyAllText = `Banco: ${safeBanco} | ${safeDoc} | ${safeTelefono}${montoBs ? ` | Monto: ${montoBs} Bs` : ''}`;

                      return (
                        <div style={{ background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                          <span style={{ fontSize: '0.82rem', color: '#60a5fa', fontWeight: '700' }}>
                            Instrucciones de Pago de {selectedRepayContrib.funder_name} (Pago Móvil):
                          </span>

                          {montoBsFormatted && (
                            <div 
                              onClick={() => handleCopy('monto', montoBs)}
                              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.06)', padding: '8px 12px', borderRadius: '8px', cursor: 'pointer' }}
                            >
                              <div>
                                <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Monto a pagar (Tasa BCV: {bcvRate})</div>
                                <div style={{ fontSize: '0.95rem', color: '#10b981', fontWeight: '700' }}>{montoBsFormatted} Bs</div>
                              </div>
                              <span style={{ color: copiedField === 'monto' ? '#34d399' : '#94a3b8', fontSize: '0.9rem' }}>
                                {copiedField === 'monto' ? '✓' : '📋'}
                              </span>
                            </div>
                          )}

                          <div 
                            onClick={() => handleCopy('banco', config.banco || safeBanco)}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.06)', padding: '8px 12px', borderRadius: '8px', cursor: 'pointer' }}
                          >
                            <div>
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Banco</div>
                              <div style={{ fontSize: '0.9rem', color: '#f8fafc', fontWeight: '600' }}>{safeBanco}</div>
                            </div>
                            <span style={{ color: copiedField === 'banco' ? '#34d399' : '#94a3b8', fontSize: '0.9rem' }}>
                              {copiedField === 'banco' ? '✓' : '📋'}
                            </span>
                          </div>

                          <div 
                            onClick={() => handleCopy('doc', safeDoc)}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.06)', padding: '8px 12px', borderRadius: '8px', cursor: 'pointer' }}
                          >
                            <div>
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Documento</div>
                              <div style={{ fontSize: '0.9rem', color: '#f8fafc', fontWeight: '600' }}>{safeDoc}</div>
                            </div>
                            <span style={{ color: copiedField === 'doc' ? '#34d399' : '#94a3b8', fontSize: '0.9rem' }}>
                              {copiedField === 'doc' ? '✓' : '📋'}
                            </span>
                          </div>

                          <div 
                            onClick={() => handleCopy('tel', safeTelefono)}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.06)', padding: '8px 12px', borderRadius: '8px', cursor: 'pointer' }}
                          >
                            <div>
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Teléfono</div>
                              <div style={{ fontSize: '0.9rem', color: '#f8fafc', fontWeight: '600' }}>{safeTelefono}</div>
                            </div>
                            <span style={{ color: copiedField === 'tel' ? '#34d399' : '#94a3b8', fontSize: '0.9rem' }}>
                              {copiedField === 'tel' ? '✓' : '📋'}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleCopy('all', copyAllText)}
                            style={{
                              backgroundColor: 'rgba(59, 130, 246, 0.15)',
                              border: '1px solid rgba(59, 130, 246, 0.3)',
                              color: copiedField === 'all' ? '#34d399' : '#60a5fa',
                              borderRadius: '8px',
                              padding: '9px',
                              fontSize: '0.85rem',
                              fontWeight: '700',
                              cursor: 'pointer',
                              marginTop: '0.2rem',
                              textAlign: 'center',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.5rem'
                            }}
                          >
                            {copiedField === 'all' ? '✅ ¡Copiado al portapapeles!' : '📋  Copiar todo para el banco'}
                          </button>
                        </div>
                      );
                    }

                    if (repayMethod === 'Transferencia Bancaria' && typeof config === 'object') {
                      const parsedMonto = parseFloat(repayAmount);
                      const montoBsStr = bcvRate && !isNaN(parsedMonto) && parsedMonto > 0 
                        ? (parsedMonto * parseFloat(bcvRate)).toFixed(2) 
                        : null;
                      return (
                        <BankTransferCard
                          data={config}
                          montoBs={montoBsStr}
                          recipientName={selectedRepayContrib.funder_name}
                          tasaLabel={bcvRate ? `Tasa BCV: ${bcvRate}` : null}
                        />
                      );
                    }

                    if (repayMethod === 'Zelle') {
                      const email = typeof config === 'object' ? config?.email : config;
                      if (!email) {
                        return (
                          <div style={{ background: 'rgba(234, 179, 8, 0.1)', border: '1px solid rgba(234, 179, 8, 0.3)', borderRadius: '10px', padding: '0.85rem', fontSize: '0.85rem', color: '#fde047' }}>
                            ⚠️ El acreedor no configuró cuenta Zelle.
                          </div>
                        );
                      }
                      return (
                        <div style={{ background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                          <span style={{ fontSize: '0.82rem', color: '#60a5fa', fontWeight: '700' }}>
                            Cuenta Zelle de {selectedRepayContrib.funder_name}:
                          </span>
                          <div 
                            onClick={() => handleCopy('zelle', email)}
                            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.06)', padding: '8px 12px', borderRadius: '8px', cursor: 'pointer' }}
                          >
                            <div>
                              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Correo / Destinatario</div>
                              <div style={{ fontSize: '0.9rem', color: '#f8fafc', fontWeight: '600' }}>{email}</div>
                            </div>
                            <span style={{ color: copiedField === 'zelle' ? '#34d399' : '#94a3b8', fontSize: '0.9rem' }}>
                              {copiedField === 'zelle' ? '✓' : '📋'}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    if (repayMethod === 'Efectivo USD') {
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                          <CashDeliveryCard
                            data={config}
                            montoUsd={repayAmount}
                            recipientName={selectedRepayContrib.funder_name}
                          />
                          <CashPayrollInput
                            targetAmount={parseFloat(repayAmount) || 0}
                            payroll={repayCashPayroll}
                            onPayrollChange={setRepayCashPayroll}
                            serials={repayCashSerials}
                            onSerialsChange={setRepayCashSerials}
                            deliveryNote={repayCashDeliveryNote}
                            onDeliveryNoteChange={setRepayCashDeliveryNote}
                          />
                        </div>
                      );
                    }

                    return (
                      <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(255, 255, 255, 0.08)', borderRadius: '10px', padding: '0.85rem', fontSize: '0.85rem', color: '#94a3b8' }}>
                        {typeof config === 'string' ? config : 'Coordina la devolución directamente con el acreedor.'}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Referencia (Opcional) */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  Referencia (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Número de referencia o nota"
                  value={repayReference}
                  onChange={(e) => setRepayReference(e.target.value)}
                  style={{
                    width: '100%',
                    backgroundColor: 'var(--bg-primary)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '0.65rem 0.85rem',
                    color: '#f8fafc',
                    fontSize: '0.9rem',
                  }}
                />
              </div>

              {/* Comprobante (Opcional) */}
              <div>
                <label style={{ fontSize: '0.85rem', fontWeight: '600', color: '#cbd5e1', display: 'block', marginBottom: '0.4rem' }}>
                  Comprobante (Opcional)
                </label>
                <input
                  type="file"
                  id="repay-receipt-file-input"
                  accept="image/*"
                  style={{ position: 'absolute', width: '1px', height: '1px', opacity: 0, pointerEvents: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setRepayReceiptFile(file);
                      setRepayReceiptPreview(URL.createObjectURL(file));
                    }
                    e.target.value = '';
                  }}
                />
                <label
                  htmlFor="repay-receipt-file-input"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    backgroundColor: 'rgba(59, 130, 246, 0.1)',
                    border: '1px dashed rgba(59, 130, 246, 0.4)',
                    borderRadius: '8px',
                    padding: '0.65rem',
                    color: '#60a5fa',
                    fontWeight: '600',
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.4rem',
                  }}
                >
                  📎 {repayReceiptFile ? 'Cambiar Comprobante' : 'Adjuntar Comprobante'}
                </label>
                {repayReceiptPreview && (
                  <div style={{ marginTop: '0.65rem', textAlign: 'center' }}>
                    <img
                      src={repayReceiptPreview}
                      alt="Comprobante"
                      style={{
                        maxHeight: '140px',
                        maxWidth: '100%',
                        borderRadius: '8px',
                        objectFit: 'contain',
                        backgroundColor: 'rgba(0, 0, 0, 0.3)',
                      }}
                    />
                    <div style={{ marginTop: '0.35rem' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setRepayReceiptFile(null);
                          setRepayReceiptPreview(null);
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#ef4444',
                          fontSize: '0.75rem',
                          cursor: 'pointer',
                          fontWeight: '600',
                        }}
                      >
                        🗑️ Quitar comprobante
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Botones de Acción */}
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowRepayModal(false)}
                  style={{
                    flex: 1,
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '8px',
                    padding: '0.75rem',
                    color: '#f8fafc',
                    fontWeight: '600',
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={repaying}
                  style={{
                    flex: 1,
                    backgroundColor: '#2563eb',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '0.75rem',
                    color: '#ffffff',
                    fontWeight: '600',
                    cursor: repaying ? 'not-allowed' : 'pointer',
                    boxShadow: '0 4px 12px rgba(37, 99, 235, 0.4)',
                  }}
                >
                  {repaying ? 'Confirmando...' : 'Confirmar'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Visor de Comprobantes */}
      {showReceiptViewer && selectedReceipt && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 100000,
            padding: '1rem',
          }}
          onClick={() => setShowReceiptViewer(false)}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              borderRadius: '16px',
              padding: '1.25rem',
              maxWidth: '32rem',
              width: '100%',
              color: '#f8fafc',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '700' }}>
                  {selectedReceipt.title || 'Comprobante de Pago'}
                </h3>
                <div style={{ fontSize: '0.825rem', color: '#94a3b8', marginTop: '2px' }}>
                  {selectedReceipt.amount && (
                    <span style={{ color: '#34d399', fontWeight: '700', marginRight: '6px' }}>
                      {selectedReceipt.amount}
                    </span>
                  )}
                  {selectedReceipt.method && <span>• Vía {selectedReceipt.method} </span>}
                  {selectedReceipt.reference && <span>• Ref: {selectedReceipt.reference}</span>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowReceiptViewer(false)}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{
              background: 'var(--bg-primary)',
              borderRadius: '8px',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '200px',
              maxHeight: '60vh',
              border: '1px solid rgba(255, 255, 255, 0.08)'
            }}>
              <img
                src={selectedReceipt.url}
                alt="Comprobante"
                style={{ maxWidth: '100%', maxHeight: '60vh', objectFit: 'contain' }}
                onError={(e) => {
                  e.target.style.display = 'none';
                  if (e.target.nextSibling) e.target.nextSibling.style.display = 'block';
                }}
              />
              <div style={{ display: 'none', padding: '2rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.9rem' }}>
                <p>⚠️ No se pudo cargar la imagen directamente.</p>
                <a
                  href={selectedReceipt.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: '#60a5fa', textDecoration: 'underline', fontWeight: '600' }}
                >
                  Abrir comprobante en nueva pestaña ↗
                </a>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <a
                href={selectedReceipt.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: '0.8rem', color: '#60a5fa', textDecoration: 'underline' }}
              >
                Ver en tamaño completo ↗
              </a>
              <button
                type="button"
                onClick={() => setShowReceiptViewer(false)}
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  border: 'none',
                  color: '#f8fafc',
                  borderRadius: '6px',
                  padding: '6px 14px',
                  fontSize: '0.85rem',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
