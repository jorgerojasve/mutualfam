import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TouchableWithoutFeedback,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
} from 'react-native';
import { loansApi } from '../api/client';
import { Ionicons } from '@expo/vector-icons';
import {
  VENEZUELAN_BANKS,
  getBankLabel,
  cleanAccountNumber,
  formatAccountNumber,
  findBankByAccount,
} from '../utils/banks';
import theme from '../utils/theme';
import { getPersistedPaymentConfig, setPersistedPaymentConfig } from '../utils/paymentConfig';

const AVAILABLE_PAYMENT_METHODS = [
  'Pago Móvil',
  'Transferencia Bancaria',
  'Efectivo USD',
  'Efectivo Bolívares',
  'Binance',
];

export const DOCUMENT_TYPES = [
  {
    key: 'Persona',
    prefix: 'V',
    title: 'V - Venezolano',
    subtitle: 'Cédula de identidad venezolana',
  },
  {
    key: 'Extranjero',
    prefix: 'E',
    title: 'E - Extranjero',
    subtitle: 'Cédula de extranjería',
  },
  {
    key: 'Comercio',
    prefix: 'J',
    title: 'J - Jurídico / Comercio (RIF)',
    subtitle: 'Empresas, comercios y firmas personales',
  },
  {
    key: 'Gubernamental',
    prefix: 'G',
    title: 'G - Gubernamental (RIF)',
    subtitle: 'Instituciones públicas y entes del Estado',
  },
  {
    key: 'Comuna',
    prefix: 'C',
    title: 'C - Comuna / Consejo Comunal (RIF)',
    subtitle: 'Comunas, consejos comunales y poder popular',
  },
];

export const getDocTypeInfo = (tipo) => {
  const t = (tipo || 'Persona').toString().trim();
  if (t === 'Persona' || t === 'V') return DOCUMENT_TYPES[0];
  if (t === 'Extranjero' || t === 'E') return DOCUMENT_TYPES[1];
  if (t === 'Comercio' || t === 'J') return DOCUMENT_TYPES[2];
  if (t === 'Gubernamental' || t === 'G') return DOCUMENT_TYPES[3];
  if (t === 'Comuna' || t === 'C') return DOCUMENT_TYPES[4];
  return DOCUMENT_TYPES[0];
};

export const CASH_USD_TYPICAL_CONDITIONS = [
  'Billetes en buen estado (sin roturas, manchas ni rayones)',
  'Monto exacto (no se dispone de vuelto en divisas)',
  'Series posteriores a 2013 (azules)',
  'Acepto billetes de cualquier denominación ($1 a $100)',
  'Preferiblemente billetes de $10, $20 o $50',
];

export const CASH_USD_QUICK_SCHEDULES = [
  'Lunes a Viernes (9:00 am - 4:00 pm)',
  'Fines de semana previa cita',
  'Horario corrido (8:30 am - 5:30 pm)',
  'A convenir por WhatsApp',
];

export default function PaymentConfigModal({
  visible,
  onClose,
  onSuccess,
  initialConfig = null,
}) {
  const [paymentConfig, setPaymentConfig] = useState(initialConfig || {});
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [selectedConfigMethod, setSelectedConfigMethod] = useState(null);
  const [banks, setBanks] = useState(VENEZUELAN_BANKS);
  const [isPickingBank, setIsPickingBank] = useState(false);
  const [bankSearch, setBankSearch] = useState('');
  const [pmErrors, setPmErrors] = useState({});
  const [tbErrors, setTbErrors] = useState({});
  const [usdErrors, setUsdErrors] = useState({});
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [docPickerTarget, setDocPickerTarget] = useState(null);
  const configScrollRef = useRef(null);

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

  useEffect(() => {
    if (visible) {
      loadData();
    } else {
      setSelectedConfigMethod(null);
      setIsPickingBank(false);
      setBankSearch('');
      setPmErrors({});
      setTbErrors({});
      setUsdErrors({});
    }
  }, [visible]);

  const isMethodConfigured = (method, cfg = paymentConfig) => {
    const val = cfg?.[method];
    if (!val) return false;
    if (method === 'Pago Móvil' && typeof val === 'object') {
      return Boolean((val.banco || '').trim() && (val.cedula || '').trim() && (val.telefono || '').trim());
    }
    if (method === 'Transferencia Bancaria' && typeof val === 'object') {
      const cuenta = cleanAccountNumber(val.numero_cuenta || '');
      return Boolean((val.banco || '').trim() && cuenta.length === 20 && (val.cedula || '').trim() && (val.titular || '').trim());
    }
    if (method === 'Efectivo USD' && typeof val === 'object') {
      return Boolean((val.telefono || '').trim() && ((val.lugar || '').trim() || (val.zona_entrega || '').trim()));
    }
    if (typeof val === 'string') return Boolean(val.trim());
    return false;
  };

  const handleDeleteMethod = (method) => {
    Alert.alert(
      `Eliminar ${method}`,
      `¿Seguro que deseas eliminar los datos configurados de ${method}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sí, Eliminar',
          style: 'destructive',
          onPress: async () => {
            const updatedConfig = { ...paymentConfig };
            delete updatedConfig[method];
            setPaymentConfig(updatedConfig);
            if (selectedConfigMethod === method) {
              setSelectedConfigMethod(null);
            }
            setSavingConfig(true);
            try {
              const payload = JSON.stringify(updatedConfig);
              await loansApi.updatePaymentMethods({ payment_methods_json: payload });
              await setPersistedPaymentConfig(updatedConfig);
              if (onSuccess) onSuccess(updatedConfig);
              Alert.alert('Eliminado', `Se eliminó ${method} de tus datos de pago.`);
            } catch (err) {
              Alert.alert('Error', 'No se pudo guardar la eliminación en el servidor. Intenta presionar "Guardar Todo".');
            } finally {
              setSavingConfig(false);
            }
          },
        },
      ]
    );
  };

  const loadData = async () => {
    setLoadingInitial(true);
    try {
      let apiSucceeded = false;
      let pmRes = null;
      const [pmResult, banksRes] = await Promise.all([
        loansApi.getPaymentMethods().then((r) => { apiSucceeded = true; return r; }).catch(() => null),
        loansApi.getBanks().catch(() => null),
      ]);
      pmRes = pmResult;

      if (apiSucceeded) {
        let parsed = {};
        if (pmRes?.payment_methods_json) {
          try {
            const tmp = JSON.parse(pmRes.payment_methods_json);
            if (tmp && typeof tmp === 'object') parsed = tmp;
          } catch (_) {
            parsed = {};
          }
        }
        // Limpiar entradas vacías o incompletas que no estén realmente configuradas
        const cleaned = {};
        Object.keys(parsed).forEach((k) => {
          if (isMethodConfigured(k, parsed)) {
            cleaned[k] = parsed[k];
          }
        });
        setPaymentConfig(cleaned);
        await setPersistedPaymentConfig(cleaned);
      } else if (initialConfig && Object.keys(initialConfig).length > 0) {
        setPaymentConfig(initialConfig);
      } else {
        const cached = await getPersistedPaymentConfig();
        setPaymentConfig(cached && typeof cached === 'object' ? cached : {});
      }

      if (Array.isArray(banksRes) && banksRes.length > 0) {
        setBanks(banksRes);
      } else {
        setBanks(VENEZUELAN_BANKS);
      }
    } catch (e) {
      console.warn('Error loading payment config or banks', e);
    } finally {
      setLoadingInitial(false);
    }
  };

  const handleConfirmConfigMethod = () => {
    if (selectedConfigMethod === 'Pago Móvil') {
      const pm = paymentConfig['Pago Móvil'] || {};
      const banco = (pm.banco || '').trim();
      const cedula = (pm.cedula || '').trim();
      const telefono = (pm.telefono || '').trim().replace(/[-\s]/g, '');

      const isEmpty = !banco && !cedula && !telefono;
      if (isEmpty) {
        setPmErrors({});
        const updatedConfig = { ...paymentConfig };
        delete updatedConfig['Pago Móvil'];
        setPaymentConfig(updatedConfig);
        setSelectedConfigMethod(null);
        return;
      }

      const errors = {};
      if (!banco) {
        errors.banco = 'Debes seleccionar un banco.';
      }
      if (!cedula) {
        errors.cedula = 'Ingresa el número de documento.';
      } else if (!/^\d{5,10}$/.test(cedula)) {
        errors.cedula = 'El documento debe tener entre 5 y 10 dígitos numéricos.';
      }
      if (!telefono) {
        errors.telefono = 'Ingresa el número de teléfono.';
      } else if (!/^04\d{9}$/.test(telefono)) {
        errors.telefono = 'El teléfono debe comenzar con 04 y tener 11 dígitos (ej. 04141234567).';
      }

      if (Object.keys(errors).length > 0) {
        setPmErrors(errors);
        return;
      }

      setPmErrors({});
      setPaymentConfig({
        ...paymentConfig,
        'Pago Móvil': { ...(pm || {}), banco, cedula, telefono },
      });
      setSelectedConfigMethod(null);
      return;
    }

    if (selectedConfigMethod === 'Transferencia Bancaria') {
      const tb = paymentConfig['Transferencia Bancaria'] || {};
      const banco = (tb.banco || '').trim();
      const tipo_cuenta = tb.tipo_cuenta || 'Corriente';
      const numero_cuenta = cleanAccountNumber(tb.numero_cuenta);
      const titular = (tb.titular || '').trim();
      const tipo_doc = tb.tipo_doc || 'Persona';
      const cedula = (tb.cedula || '').trim().replace(/\D/g, '');
      const email = (tb.email || '').trim().toLowerCase();
      const telefono = (tb.telefono || '').trim().replace(/[-\s]/g, '');

      const isEmpty = !banco && !numero_cuenta && !titular && !cedula;
      if (isEmpty) {
        setTbErrors({});
        const updatedConfig = { ...paymentConfig };
        delete updatedConfig['Transferencia Bancaria'];
        setPaymentConfig(updatedConfig);
        setSelectedConfigMethod(null);
        return;
      }

      const errors = {};
      if (!banco) {
        errors.banco = 'Debes seleccionar un banco.';
      }
      if (!numero_cuenta) {
        errors.numero_cuenta = 'Ingresa el número de cuenta de 20 dígitos.';
      } else if (numero_cuenta.length !== 20) {
        errors.numero_cuenta = `El número de cuenta debe tener exactamente 20 dígitos (actualmente ${numero_cuenta.length}).`;
      } else if (banco && numero_cuenta.slice(0, 4) !== banco) {
        errors.numero_cuenta = `Los primeros 4 dígitos deben coincidir con el código del banco seleccionado (${banco}).`;
      }

      if (!titular) {
        errors.titular = 'Ingresa el nombre del titular de la cuenta.';
      } else if (titular.length < 3) {
        errors.titular = 'El nombre del titular debe tener al menos 3 caracteres.';
      }

      if (!cedula) {
        errors.cedula = 'Ingresa el número de documento / RIF.';
      } else if (!/^\d{5,10}$/.test(cedula)) {
        errors.cedula = 'El documento debe tener entre 5 y 10 dígitos numéricos.';
      }

      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.email = 'Ingresa un correo electrónico válido o déjalo en blanco.';
      }

      if (Object.keys(errors).length > 0) {
        setTbErrors(errors);
        return;
      }

      setTbErrors({});
      setPaymentConfig({
        ...paymentConfig,
        'Transferencia Bancaria': {
          ...(tb || {}),
          banco,
          tipo_cuenta,
          numero_cuenta,
          titular,
          tipo_doc,
          cedula,
          email: email || undefined,
          telefono: telefono || undefined,
        },
      });
      setSelectedConfigMethod(null);
      return;
    }

    if (selectedConfigMethod === 'Efectivo USD') {
      const usd = typeof paymentConfig['Efectivo USD'] === 'object' && paymentConfig['Efectivo USD'] !== null
        ? paymentConfig['Efectivo USD']
        : {};
      const telefono = (usd.telefono || '').trim().replace(/[-\s]/g, '');
      const lugar = (usd.lugar || usd.zona_entrega || '').trim();
      const horario = (usd.horario || '').trim();
      const condiciones = Array.isArray(usd.condiciones) ? usd.condiciones : [];
      const notas = (usd.notas || '').trim();

      const isEmpty = !telefono && !lugar && !horario && condiciones.length === 0 && !notas;
      if (isEmpty) {
        setUsdErrors({});
        const updatedConfig = { ...paymentConfig };
        delete updatedConfig['Efectivo USD'];
        setPaymentConfig(updatedConfig);
        setSelectedConfigMethod(null);
        return;
      }

      const errors = {};
      if (!telefono) {
        errors.telefono = 'Ingresa el teléfono o WhatsApp para coordinar la entrega.';
      } else if (telefono.replace(/\D/g, '').length < 10) {
        errors.telefono = 'El teléfono debe tener al menos 10 dígitos (ej. 04141234567).';
      }

      if (!lugar) {
        errors.lugar = 'Ingresa el lugar o zona de preferencia para la entrega.';
      } else if (lugar.length < 3) {
        errors.lugar = 'Indica una zona o lugar válido (al menos 3 caracteres).';
      }

      if (Object.keys(errors).length > 0) {
        setUsdErrors(errors);
        return;
      }

      setUsdErrors({});
      setPaymentConfig({
        ...paymentConfig,
        'Efectivo USD': {
          telefono: (usd.telefono || '').trim(),
          lugar,
          horario: horario || undefined,
          condiciones: condiciones.length > 0 ? condiciones : undefined,
          notas: notas || undefined,
        },
      });
      setSelectedConfigMethod(null);
      return;
    }

    setSelectedConfigMethod(null);
  };

  const handleSaveConfig = async () => {
    const configToSave = { ...paymentConfig };

    for (const method of Object.keys(configToSave)) {
      if (method === 'Pago Móvil') {
        const pm = configToSave['Pago Móvil'];
        if (typeof pm === 'object') {
          const isEmpty = !pm.banco && !pm.telefono && !pm.cedula;
          if (isEmpty) {
            delete configToSave['Pago Móvil'];
          } else if (!pm.banco || !pm.telefono || !pm.cedula) {
            Alert.alert(
              'Incompleto',
              'Por favor completa todos los campos de Pago Móvil (banco, documento y teléfono) o déjalos todos en blanco para eliminar el método.'
            );
            return;
          }
        }
      } else if (method === 'Transferencia Bancaria') {
        const tb = configToSave['Transferencia Bancaria'];
        if (typeof tb === 'object') {
          const isEmpty = !tb.banco && !tb.numero_cuenta && !tb.titular && !tb.cedula;
          if (isEmpty) {
            delete configToSave['Transferencia Bancaria'];
          } else if (
            !tb.banco ||
            !tb.numero_cuenta ||
            cleanAccountNumber(tb.numero_cuenta).length !== 20 ||
            !tb.titular ||
            !tb.cedula
          ) {
            Alert.alert(
              'Incompleto',
              'Por favor completa todos los campos requeridos de Transferencia Bancaria (banco, cuenta de 20 dígitos, titular y documento) o déjalos todos en blanco para eliminar el método.'
            );
            return;
          }
        }
      } else if (method === 'Efectivo USD') {
        const usd = configToSave['Efectivo USD'];
        if (typeof usd === 'object' && usd !== null) {
          const isEmpty = !usd.telefono && !usd.lugar && !usd.zona_entrega && !usd.horario && !usd.notas;
          if (isEmpty) {
            delete configToSave['Efectivo USD'];
          } else if (!usd.telefono || (!usd.lugar && !usd.zona_entrega)) {
            Alert.alert(
              'Incompleto',
              'Por favor completa al menos el teléfono y lugar de entrega para Efectivo USD, o déjalos en blanco para eliminar el método.'
            );
            return;
          }
        }
      } else {
        if (!configToSave[method] || configToSave[method].trim() === '') {
          delete configToSave[method];
        }
      }
    }

    setSavingConfig(true);
    try {
      await setPersistedPaymentConfig(configToSave);
      await loansApi.updatePaymentMethods(JSON.stringify(configToSave));
      setPaymentConfig(configToSave);
      Alert.alert('Guardado', 'Tus datos de pago han sido guardados exitosamente.');
      if (onSuccess) onSuccess(configToSave);
      if (onClose) onClose();
    } catch (e) {
      Alert.alert('Error', 'No se pudo guardar la configuración de pagos.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRequestClose = () => {
    if (docPickerTarget) {
      setDocPickerTarget(null);
    } else if (isPickingBank) {
      setIsPickingBank(false);
    } else if (selectedConfigMethod) {
      setSelectedConfigMethod(null);
      setPmErrors({});
      setTbErrors({});
      setUsdErrors({});
      setDocPickerTarget(null);
    } else {
      if (onClose) onClose();
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      statusBarTranslucent={true}
      onRequestClose={handleRequestClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
      >
        <View
          style={[
            styles.modalContent,
            { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' },
          ]}
        >
          <ScrollView
            ref={configScrollRef}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={true}
            nestedScrollEnabled={true}
            contentContainerStyle={{
              flexGrow: 1,
              paddingRight: 12,
              paddingBottom: keyboardVisible ? 40 : 25,
            }}
          >
            {loadingInitial ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#3b82f6" />
                <Text style={{ color: '#94a3b8', marginTop: 12, fontSize: 14 }}>
                  Cargando datos de pago...
                </Text>
              </View>
            ) : !selectedConfigMethod ? (
              <>
                <Text style={styles.modalTitle}>Mis Datos de Pago</Text>
                <Text style={{ color: '#94a3b8', marginBottom: 15 }}>
                  Configura tus métodos para recibir pagos de préstamos y aportes de colectas.
                </Text>

                {AVAILABLE_PAYMENT_METHODS.map((method) => {
                  const isConfigured = isMethodConfigured(method);
                  const isDisabled =
                    method !== 'Pago Móvil' &&
                    method !== 'Transferencia Bancaria' &&
                    method !== 'Efectivo USD';
                  return (
                    <View
                      key={method}
                      style={[
                        styles.input,
                        {
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingVertical: 0,
                          paddingHorizontal: 0,
                        },
                        isDisabled && { opacity: 0.5 },
                      ]}
                    >
                      <TouchableOpacity
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingVertical: 14,
                          paddingLeft: 14,
                          paddingRight: isConfigured ? 8 : 14,
                        }}
                        onPress={() => {
                          if (isDisabled) {
                            Alert.alert('En desarrollo', 'Esta opción de pago aún no está implementada.');
                            return;
                          }
                          setSelectedConfigMethod(method);
                        }}
                        activeOpacity={isDisabled ? 1 : 0.7}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          {method === 'Pago Móvil' ? (
                            <Ionicons name="phone-portrait-outline" size={17} color="#38bdf8" />
                          ) : method === 'Transferencia Bancaria' ? (
                            <Ionicons name="swap-horizontal" size={19} color="#818cf8" />
                          ) : method === 'Efectivo USD' ? (
                            <Ionicons name="cash-outline" size={18} color="#10b981" />
                          ) : (
                            <Ionicons name="card-outline" size={17} color="#94a3b8" />
                          )}
                          <Text style={[{ color: '#fff' }, isDisabled && { color: '#94a3b8' }]}>
                            {method}
                          </Text>
                        </View>
                        {isConfigured && (
                          <Text style={{ color: '#10b981', fontSize: 12, fontWeight: '700' }}>
                            ✓ Configurado
                          </Text>
                        )}
                      </TouchableOpacity>
                      {isConfigured && !isDisabled && (
                        <TouchableOpacity
                          onPress={() => handleDeleteMethod(method)}
                          style={{
                            paddingVertical: 12,
                            paddingHorizontal: 12,
                            borderLeftWidth: 1,
                            borderLeftColor: 'rgba(255,255,255,0.08)',
                          }}
                          activeOpacity={0.7}
                        >
                          <Ionicons name="trash-outline" size={18} color="#f87171" />
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}

                <View style={styles.modalActions}>
                  <TouchableOpacity style={styles.modalCancel} onPress={onClose}>
                    <Text style={styles.modalCancelText}>Cerrar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modalSubmit}
                    onPress={handleSaveConfig}
                    disabled={savingConfig}
                  >
                    {savingConfig ? (
                      <ActivityIndicator color="#fff" />
                    ) : (
                      <Text style={styles.modalSubmitText}>Guardar Todo</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            ) : isPickingBank ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 15 }}>
                  <TouchableOpacity onPress={() => setIsPickingBank(false)} style={{ marginRight: 15 }}>
                    <Text style={{ color: '#3b82f6', fontSize: 16 }}>← Volver</Text>
                  </TouchableOpacity>
                  <Text style={[styles.modalTitle, { marginBottom: 0 }]}>Seleccionar Banco</Text>
                </View>

                <TextInput
                  style={[styles.input, { marginBottom: 10 }]}
                  value={bankSearch}
                  onChangeText={setBankSearch}
                  placeholder="Buscar por nombre o código (ej. 0102)..."
                  placeholderTextColor="#475569"
                  autoFocus={true}
                />

                <View
                  style={{
                    maxHeight: keyboardVisible ? 180 : 280,
                    borderWidth: 1,
                    borderColor: '#334155',
                    borderRadius: 8,
                    overflow: 'hidden',
                    marginBottom: 15,
                  }}
                >
                  <ScrollView nestedScrollEnabled={true} keyboardShouldPersistTaps="handled">
                    {banks
                      .filter((b) => {
                        if (!bankSearch.trim()) return true;
                        const q = bankSearch.toLowerCase().trim();
                        return b.code.includes(q) || b.name.toLowerCase().includes(q);
                      })
                      .map((b) => {
                        const currentBankCode =
                          selectedConfigMethod === 'Pago Móvil'
                            ? paymentConfig['Pago Móvil']?.banco
                            : paymentConfig['Transferencia Bancaria']?.banco;
                        const isSelected = currentBankCode === b.code;

                        return (
                          <TouchableOpacity
                            key={b.code}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              paddingVertical: 12,
                              paddingHorizontal: 12,
                              backgroundColor: isSelected ? '#1e293b' : '#0f172a',
                              borderBottomWidth: 1,
                              borderBottomColor: '#1e293b',
                            }}
                            onPress={() => {
                              if (selectedConfigMethod === 'Pago Móvil') {
                                setPaymentConfig({
                                  ...paymentConfig,
                                  'Pago Móvil': {
                                    ...(paymentConfig['Pago Móvil'] || {}),
                                    banco: b.code,
                                  },
                                });
                                setPmErrors((prev) => ({ ...prev, banco: null }));
                              } else if (selectedConfigMethod === 'Transferencia Bancaria') {
                                const currentAcc = cleanAccountNumber(
                                  paymentConfig['Transferencia Bancaria']?.numero_cuenta || ''
                                );
                                let newAcc = currentAcc;
                                if (!currentAcc) {
                                  newAcc = b.code;
                                } else if (currentAcc.length >= 4 && currentAcc.slice(0, 4) !== b.code) {
                                  newAcc = b.code + currentAcc.slice(4);
                                }
                                setPaymentConfig({
                                  ...paymentConfig,
                                  'Transferencia Bancaria': {
                                    ...(paymentConfig['Transferencia Bancaria'] || {}),
                                    banco: b.code,
                                    numero_cuenta: newAcc,
                                  },
                                });
                                setTbErrors((prev) => ({ ...prev, banco: null, numero_cuenta: null }));
                              }
                              setIsPickingBank(false);
                            }}
                          >
                            <View
                              style={{
                                backgroundColor: '#1e3a8a',
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 6,
                                marginRight: 10,
                              }}
                            >
                              <Text style={{ color: '#93c5fd', fontWeight: '700', fontSize: 13 }}>
                                {b.code}
                              </Text>
                            </View>
                            <Text style={{ color: '#fff', fontSize: 14, flex: 1 }}>{b.name}</Text>
                            {isSelected && (
                              <Text
                                style={{
                                  color: '#10b981',
                                  fontWeight: 'bold',
                                  fontSize: 16,
                                  marginLeft: 8,
                                }}
                              >
                                ✓
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                  </ScrollView>
                </View>

                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={[styles.modalCancel, { width: '100%' }]}
                    onPress={() => setIsPickingBank(false)}
                  >
                    <Text style={styles.modalCancelText}>Cancelar</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 15 }}>
                  <TouchableOpacity
                    onPress={() => {
                      setPmErrors({});
                      setTbErrors({});
                      setSelectedConfigMethod(null);
                      setDocPickerTarget(null);
                    }}
                    style={{ marginRight: 15 }}
                  >
                    <Text style={{ color: '#3b82f6', fontSize: 16 }}>← Volver</Text>
                  </TouchableOpacity>
                  <Text style={[styles.modalTitle, { marginBottom: 0 }]}>
                    {selectedConfigMethod}
                  </Text>
                </View>

                {selectedConfigMethod === 'Pago Móvil' ? (
                  <View>
                    <Text style={styles.label}>Banco</Text>
                    <TouchableOpacity
                      style={[
                        styles.input,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                        },
                        pmErrors.banco && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      onPress={() => {
                        setBankSearch('');
                        setIsPickingBank(true);
                      }}
                    >
                      <Text
                        style={{
                          color: paymentConfig['Pago Móvil']?.banco ? '#fff' : '#64748b',
                          fontSize: 15,
                          flex: 1,
                        }}
                        numberOfLines={1}
                      >
                        {paymentConfig['Pago Móvil']?.banco
                          ? getBankLabel(paymentConfig['Pago Móvil']?.banco, banks)
                          : 'Selecciona tu banco...'}
                      </Text>
                      <Text
                        style={{
                          color: '#60a5fa',
                          fontSize: 13,
                          fontWeight: '600',
                          marginLeft: 8,
                        }}
                      >
                        Elegir ▼
                      </Text>
                    </TouchableOpacity>
                    {pmErrors.banco && (
                      <Text style={styles.errorText}>{pmErrors.banco}</Text>
                    )}

                    <Text style={styles.label}>Tipo de Documento</Text>
                    <TouchableOpacity
                      style={[
                        styles.input,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                          marginBottom: 15,
                        },
                      ]}
                      onPress={() => {
                        Keyboard.dismiss();
                        setDocPickerTarget('Pago Móvil');
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                        <View style={styles.docBadge}>
                          <Text style={styles.docBadgeText}>
                            {getDocTypeInfo(paymentConfig['Pago Móvil']?.tipo_doc).prefix}
                          </Text>
                        </View>
                        <Text
                          style={{
                            color: '#fff',
                            fontSize: 15,
                            fontWeight: '500',
                            marginLeft: 10,
                            flex: 1,
                          }}
                          numberOfLines={1}
                        >
                          {getDocTypeInfo(paymentConfig['Pago Móvil']?.tipo_doc).title}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: '#60a5fa',
                          fontSize: 13,
                          fontWeight: '600',
                          marginLeft: 8,
                        }}
                      >
                        Elegir ▼
                      </Text>
                    </TouchableOpacity>

                    <Text style={styles.label}>Número de documento</Text>
                    <TextInput
                      style={[
                        styles.input,
                        pmErrors.cedula && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="numeric"
                      value={paymentConfig['Pago Móvil']?.cedula || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Pago Móvil': {
                            ...(paymentConfig['Pago Móvil'] || {}),
                            cedula: text.replace(/\D/g, ''),
                          },
                        });
                        if (pmErrors.cedula) setPmErrors((prev) => ({ ...prev, cedula: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollTo({ y: 120, animated: true });
                        }, 150);
                      }}
                      placeholder="12345678"
                      placeholderTextColor="#475569"
                    />
                    {pmErrors.cedula && (
                      <Text style={styles.errorText}>{pmErrors.cedula}</Text>
                    )}

                    <Text style={styles.label}>Teléfono</Text>
                    <TextInput
                      style={[
                        styles.input,
                        pmErrors.telefono && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="phone-pad"
                      value={paymentConfig['Pago Móvil']?.telefono || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Pago Móvil': {
                            ...(paymentConfig['Pago Móvil'] || {}),
                            telefono: text,
                          },
                        });
                        if (pmErrors.telefono)
                          setPmErrors((prev) => ({ ...prev, telefono: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollToEnd({ animated: true });
                        }, 150);
                      }}
                      placeholder="04141234567"
                      placeholderTextColor="#475569"
                    />
                    {pmErrors.telefono && (
                      <Text style={styles.errorText}>{pmErrors.telefono}</Text>
                    )}
                  </View>
                ) : selectedConfigMethod === 'Transferencia Bancaria' ? (
                  <View>
                    <Text style={styles.label}>Banco Destino</Text>
                    <TouchableOpacity
                      style={[
                        styles.input,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                        },
                        tbErrors.banco && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      onPress={() => {
                        setBankSearch('');
                        setIsPickingBank(true);
                      }}
                    >
                      <Text
                        style={{
                          color: paymentConfig['Transferencia Bancaria']?.banco ? '#fff' : '#64748b',
                          fontSize: 15,
                          flex: 1,
                        }}
                        numberOfLines={1}
                      >
                        {paymentConfig['Transferencia Bancaria']?.banco
                          ? getBankLabel(paymentConfig['Transferencia Bancaria']?.banco, banks)
                          : 'Selecciona el banco de tu cuenta...'}
                      </Text>
                      <Text
                        style={{
                          color: '#60a5fa',
                          fontSize: 13,
                          fontWeight: '600',
                          marginLeft: 8,
                        }}
                      >
                        Elegir ▼
                      </Text>
                    </TouchableOpacity>
                    {tbErrors.banco && (
                      <Text style={styles.errorText}>{tbErrors.banco}</Text>
                    )}

                    <Text style={styles.label}>Tipo de Cuenta</Text>
                    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 15 }}>
                      {['Corriente', 'Ahorro'].map((tipo) => (
                        <TouchableOpacity
                          key={tipo}
                          style={[
                            styles.methodPill,
                            (paymentConfig['Transferencia Bancaria']?.tipo_cuenta || 'Corriente') === tipo
                              ? styles.methodPillActive
                              : null,
                            { flex: 1 },
                          ]}
                          onPress={() =>
                            setPaymentConfig({
                              ...paymentConfig,
                              'Transferencia Bancaria': {
                                ...(paymentConfig['Transferencia Bancaria'] || {}),
                                tipo_cuenta: tipo,
                              },
                            })
                          }
                        >
                          <Text
                            style={
                              (paymentConfig['Transferencia Bancaria']?.tipo_cuenta || 'Corriente') === tipo
                                ? styles.methodPillTextActive
                                : styles.methodPillText
                            }
                          >
                            {tipo}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={styles.label}>Número de Cuenta (20 dígitos)</Text>
                      <Text style={{ color: '#94a3b8', fontSize: 11, marginBottom: 4 }}>
                        {cleanAccountNumber(paymentConfig['Transferencia Bancaria']?.numero_cuenta || '').length}/20 dígitos
                      </Text>
                    </View>
                    <TextInput
                      style={[
                        styles.input,
                        { letterSpacing: 1, fontSize: 15 },
                        tbErrors.numero_cuenta && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="numeric"
                      maxLength={24}
                      value={formatAccountNumber(paymentConfig['Transferencia Bancaria']?.numero_cuenta || '')}
                      onChangeText={(text) => {
                        const cleaned = cleanAccountNumber(text);
                        const autoBank = findBankByAccount(cleaned, banks);
                        const currentBanco = paymentConfig['Transferencia Bancaria']?.banco;
                        const newBanco = !currentBanco && autoBank ? autoBank.code : currentBanco;

                        setPaymentConfig({
                          ...paymentConfig,
                          'Transferencia Bancaria': {
                            ...(paymentConfig['Transferencia Bancaria'] || {}),
                            numero_cuenta: cleaned,
                            ...(newBanco ? { banco: newBanco } : {}),
                          },
                        });
                        if (tbErrors.numero_cuenta) setTbErrors((prev) => ({ ...prev, numero_cuenta: null }));
                        if (autoBank && tbErrors.banco) setTbErrors((prev) => ({ ...prev, banco: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollTo({ y: 150, animated: true });
                        }, 150);
                      }}
                      placeholder="0102 0000 00 0000000000"
                      placeholderTextColor="#475569"
                    />
                    {tbErrors.numero_cuenta && (
                      <Text style={styles.errorText}>{tbErrors.numero_cuenta}</Text>
                    )}

                    <Text style={styles.label}>Nombre del Titular</Text>
                    <TextInput
                      style={[
                        styles.input,
                        tbErrors.titular && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      value={paymentConfig['Transferencia Bancaria']?.titular || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Transferencia Bancaria': {
                            ...(paymentConfig['Transferencia Bancaria'] || {}),
                            titular: text,
                          },
                        });
                        if (tbErrors.titular) setTbErrors((prev) => ({ ...prev, titular: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollTo({ y: 220, animated: true });
                        }, 150);
                      }}
                      placeholder="Nombre y Apellido o Razón Social"
                      placeholderTextColor="#475569"
                    />
                    {tbErrors.titular && (
                      <Text style={styles.errorText}>{tbErrors.titular}</Text>
                    )}

                    <Text style={styles.label}>Tipo de Documento</Text>
                    <TouchableOpacity
                      style={[
                        styles.input,
                        {
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 12,
                          marginBottom: 15,
                        },
                      ]}
                      onPress={() => {
                        Keyboard.dismiss();
                        setDocPickerTarget('Transferencia Bancaria');
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 }}>
                        <View style={styles.docBadge}>
                          <Text style={styles.docBadgeText}>
                            {getDocTypeInfo(paymentConfig['Transferencia Bancaria']?.tipo_doc).prefix}
                          </Text>
                        </View>
                        <Text
                          style={{
                            color: '#fff',
                            fontSize: 15,
                            fontWeight: '500',
                            marginLeft: 10,
                            flex: 1,
                          }}
                          numberOfLines={1}
                        >
                          {getDocTypeInfo(paymentConfig['Transferencia Bancaria']?.tipo_doc).title}
                        </Text>
                      </View>
                      <Text
                        style={{
                          color: '#60a5fa',
                          fontSize: 13,
                          fontWeight: '600',
                          marginLeft: 8,
                        }}
                      >
                        Elegir ▼
                      </Text>
                    </TouchableOpacity>

                    <Text style={styles.label}>Número de Documento (Cédula / RIF)</Text>
                    <TextInput
                      style={[
                        styles.input,
                        tbErrors.cedula && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="numeric"
                      value={paymentConfig['Transferencia Bancaria']?.cedula || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Transferencia Bancaria': {
                            ...(paymentConfig['Transferencia Bancaria'] || {}),
                            cedula: text.replace(/\D/g, ''),
                          },
                        });
                        if (tbErrors.cedula) setTbErrors((prev) => ({ ...prev, cedula: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollTo({ y: 300, animated: true });
                        }, 150);
                      }}
                      placeholder="12345678"
                      placeholderTextColor="#475569"
                    />
                    {tbErrors.cedula && (
                      <Text style={styles.errorText}>{tbErrors.cedula}</Text>
                    )}

                    <Text style={styles.label}>Correo Electrónico (Opcional para comprobante)</Text>
                    <TextInput
                      style={[
                        styles.input,
                        tbErrors.email && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={paymentConfig['Transferencia Bancaria']?.email || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Transferencia Bancaria': {
                            ...(paymentConfig['Transferencia Bancaria'] || {}),
                            email: text.trim(),
                          },
                        });
                        if (tbErrors.email) setTbErrors((prev) => ({ ...prev, email: null }));
                      }}
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollToEnd({ animated: true });
                        }, 150);
                      }}
                      placeholder="correo@ejemplo.com"
                      placeholderTextColor="#475569"
                    />
                    {tbErrors.email && (
                      <Text style={styles.errorText}>{tbErrors.email}</Text>
                    )}
                  </View>
                ) : selectedConfigMethod === 'Efectivo USD' ? (
                  <View>
                    <View style={styles.usdHelpCard}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                        <Ionicons name="cash-outline" size={17} color="#10b981" />
                        <Text style={styles.usdHelpCardTitle}>Recepción de Dólares en Efectivo</Text>
                      </View>
                      <Text style={styles.usdHelpCardText}>
                        Ingresa los datos para que quienes te transfieran o aporten puedan coordinar la entrega física del dinero en mano de forma segura.
                      </Text>
                    </View>

                    <Text style={styles.label}>Teléfono o WhatsApp para coordinar *</Text>
                    <TextInput
                      style={[
                        styles.input,
                        usdErrors.telefono && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      keyboardType="phone-pad"
                      value={paymentConfig['Efectivo USD']?.telefono || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Efectivo USD': {
                            ...(paymentConfig['Efectivo USD'] || {}),
                            telefono: text,
                          },
                        });
                        if (usdErrors.telefono) setUsdErrors((prev) => ({ ...prev, telefono: null }));
                      }}
                      placeholder="Ej: 04141234567"
                      placeholderTextColor="#475569"
                    />
                    {usdErrors.telefono && (
                      <Text style={styles.errorText}>{usdErrors.telefono}</Text>
                    )}

                    <Text style={styles.label}>Lugar o Zona de Entrega de Preferencia *</Text>
                    <TextInput
                      style={[
                        styles.input,
                        usdErrors.lugar && {
                          borderColor: '#ef4444',
                          borderWidth: 1.5,
                          backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        },
                      ]}
                      value={paymentConfig['Efectivo USD']?.lugar || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Efectivo USD': {
                            ...(paymentConfig['Efectivo USD'] || {}),
                            lugar: text,
                          },
                        });
                        if (usdErrors.lugar) setUsdErrors((prev) => ({ ...prev, lugar: null }));
                      }}
                      placeholder="Ej: Chacao / C.C. Líder / Mi domicilio"
                      placeholderTextColor="#475569"
                    />
                    {usdErrors.lugar && (
                      <Text style={styles.errorText}>{usdErrors.lugar}</Text>
                    )}

                    <Text style={styles.label}>Horario y Días Disponibles (Opcional)</Text>
                    <View style={styles.usdChipsWrap}>
                      {CASH_USD_QUICK_SCHEDULES.map((sched) => {
                        const isCurrent = (paymentConfig['Efectivo USD']?.horario || '') === sched;
                        return (
                          <TouchableOpacity
                            key={sched}
                            style={[styles.usdChip, isCurrent && styles.usdChipActive]}
                            onPress={() => {
                              setPaymentConfig({
                                ...paymentConfig,
                                'Efectivo USD': {
                                  ...(paymentConfig['Efectivo USD'] || {}),
                                  horario: isCurrent ? '' : sched,
                                },
                              });
                            }}
                          >
                            <Text style={[styles.usdChipText, isCurrent && styles.usdChipTextActive]}>
                              {sched}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <TextInput
                      style={styles.input}
                      value={paymentConfig['Efectivo USD']?.horario || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Efectivo USD': {
                            ...(paymentConfig['Efectivo USD'] || {}),
                            horario: text,
                          },
                        });
                      }}
                      placeholder="O escribe un horario personalizado..."
                      placeholderTextColor="#475569"
                    />

                    <Text style={styles.label}>Condiciones de los Billetes (Opcional)</Text>
                    <Text style={{ color: '#64748b', fontSize: 11.5, marginBottom: 6 }}>
                      Toca para activar o desactivar las políticas que exiges para recibir efectivo:
                    </Text>
                    <View style={styles.usdChipsWrap}>
                      {CASH_USD_TYPICAL_CONDITIONS.map((cond) => {
                        const currentConds = Array.isArray(paymentConfig['Efectivo USD']?.condiciones)
                          ? paymentConfig['Efectivo USD'].condiciones
                          : [];
                        const isSelected = currentConds.includes(cond);
                        return (
                          <TouchableOpacity
                            key={cond}
                            style={[styles.usdChip, isSelected && styles.usdChipActive]}
                            onPress={() => {
                              const nextConds = isSelected
                                ? currentConds.filter((c) => c !== cond)
                                : [...currentConds, cond];
                              setPaymentConfig({
                                ...paymentConfig,
                                'Efectivo USD': {
                                  ...(paymentConfig['Efectivo USD'] || {}),
                                  condiciones: nextConds,
                                },
                              });
                            }}
                          >
                            <Text style={[styles.usdChipText, isSelected && styles.usdChipTextActive]}>
                              {isSelected ? '✓ ' : '+ '}
                              {cond}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    <Text style={styles.label}>Notas o Instrucciones Adicionales (Opcional)</Text>
                    <TextInput
                      style={[styles.input, { height: 75, textAlignVertical: 'top' }]}
                      multiline
                      value={paymentConfig['Efectivo USD']?.notas || ''}
                      onChangeText={(text) => {
                        setPaymentConfig({
                          ...paymentConfig,
                          'Efectivo USD': {
                            ...(paymentConfig['Efectivo USD'] || {}),
                            notas: text,
                          },
                        });
                      }}
                      placeholder="Ej: Confirmar antes de salir al punto de encuentro..."
                      placeholderTextColor="#475569"
                    />
                  </View>
                ) : (
                  <View>
                    <Text style={styles.label}>Detalles de {selectedConfigMethod}</Text>
                    <TextInput
                      style={[styles.input, { height: 100, textAlignVertical: 'top' }]}
                      multiline
                      value={
                        typeof paymentConfig[selectedConfigMethod] === 'string'
                          ? paymentConfig[selectedConfigMethod]
                          : ''
                      }
                      onChangeText={(text) =>
                        setPaymentConfig({ ...paymentConfig, [selectedConfigMethod]: text })
                      }
                      onFocus={() => {
                        setTimeout(() => {
                          configScrollRef.current?.scrollToEnd({ animated: true });
                        }, 150);
                      }}
                      placeholder={`Ingresa los datos para ${selectedConfigMethod}...`}
                      placeholderTextColor="#475569"
                    />
                  </View>
                )}

                <View style={[styles.modalActions, { flexDirection: 'column', gap: 10 }]}>
                  <TouchableOpacity
                    style={[styles.modalSubmit, { width: '100%' }]}
                    onPress={handleConfirmConfigMethod}
                  >
                    <Text style={styles.modalSubmitText}>Confirmar</Text>
                  </TouchableOpacity>
                  {isMethodConfigured(selectedConfigMethod) && (
                    <TouchableOpacity
                      style={{
                        width: '100%',
                        paddingVertical: 11,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: 'rgba(248, 113, 113, 0.45)',
                        backgroundColor: 'rgba(239, 68, 68, 0.12)',
                        alignItems: 'center',
                        flexDirection: 'row',
                        justifyContent: 'center',
                        gap: 6,
                      }}
                      onPress={() => handleDeleteMethod(selectedConfigMethod)}
                      disabled={savingConfig}
                    >
                      <Ionicons name="trash-outline" size={16} color="#f87171" />
                      <Text style={{ color: '#f87171', fontWeight: '700', fontSize: 14 }}>
                        Eliminar {selectedConfigMethod}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

      {docPickerTarget && (
        <View style={styles.docPickerBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setDocPickerTarget(null)}
          />
          <View style={styles.docPickerCard}>
            <View style={styles.docPickerHeader}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.docPickerTitle}>Tipo de Documento</Text>
                <Text style={styles.docPickerSubtitle}>
                  {docPickerTarget} • Identificación oficial
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setDocPickerTarget(null)}
                style={styles.docPickerCloseBtn}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.docPickerCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingVertical: 4 }}
              keyboardShouldPersistTaps="handled"
            >
              {DOCUMENT_TYPES.map((doc, idx) => {
                const currentKey = getDocTypeInfo(paymentConfig[docPickerTarget]?.tipo_doc).key;
                const isSelected = currentKey === doc.key;
                return (
                  <TouchableOpacity
                    key={doc.key}
                    style={[
                      styles.docPickerItem,
                      isSelected && styles.docPickerItemSelected,
                      idx === DOCUMENT_TYPES.length - 1 && { borderBottomWidth: 0 },
                    ]}
                    onPress={() => {
                      setPaymentConfig((prev) => ({
                        ...prev,
                        [docPickerTarget]: {
                          ...(prev[docPickerTarget] || {}),
                          tipo_doc: doc.key,
                        },
                      }));
                      setDocPickerTarget(null);
                    }}
                    activeOpacity={0.7}
                  >
                    <View style={[styles.docBadge, isSelected && styles.docBadgeActive]}>
                      <Text style={[styles.docBadgeText, isSelected && styles.docBadgeTextActive]}>
                        {doc.prefix}
                      </Text>
                    </View>
                    <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                      <Text style={[styles.docPickerItemTitle, isSelected && styles.docPickerItemTitleActive]}>
                        {doc.title}
                      </Text>
                      <Text style={styles.docPickerItemSubtitle}>{doc.subtitle}</Text>
                    </View>
                    {isSelected ? (
                      <View style={styles.docPickerCheckCircle}>
                        <Text style={styles.docPickerCheckmark}>✓</Text>
                      </View>
                    ) : (
                      <View style={styles.docPickerRadioCircle} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 20,
  },
  modalOverlayShifted: {
    justifyContent: 'flex-start',
    paddingTop: Platform.OS === 'android' ? 35 : 55,
  },
  modalContent: {
    backgroundColor: theme.cardBg,
    borderRadius: 16,
    padding: 22,
    paddingRight: 14,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 20,
  },
  label: {
    color: '#94a3b8',
    marginBottom: 5,
    fontSize: 14,
  },
  input: {
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 8,
    color: '#fff',
    padding: 12,
    marginBottom: 15,
  },
  methodPill: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'transparent',
    alignItems: 'center',
  },
  methodPillActive: {
    borderColor: '#10b981',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  methodPillText: {
    color: '#94a3b8',
    fontSize: 13,
  },
  methodPillTextActive: {
    color: '#10b981',
    fontSize: 13,
    fontWeight: 'bold',
  },
  errorText: {
    color: '#ef4444',
    fontSize: 12,
    marginTop: -10,
    marginBottom: 12,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 10,
    gap: 10,
    paddingRight: 4,
  },
  modalCancel: {
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#94a3b8',
    fontWeight: 'bold',
  },
  modalSubmit: {
    backgroundColor: theme.accent,
    padding: 12,
    borderRadius: 8,
    minWidth: 100,
    alignItems: 'center',
  },
  modalSubmitText: {
    color: '#fff',
    fontWeight: 'bold',
  },
  docBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: 'rgba(59, 130, 246, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docBadgeActive: {
    backgroundColor: 'rgba(16, 185, 129, 0.25)',
    borderColor: '#10b981',
  },
  docBadgeText: {
    color: '#93c5fd',
    fontSize: 14,
    fontWeight: 'bold',
  },
  docBadgeTextActive: {
    color: '#34d399',
  },
  docPickerBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 9999,
    elevation: 9999,
  },
  docPickerCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    backgroundColor: '#0f172a',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#3b82f6',
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.6,
    shadowRadius: 20,
    elevation: 30,
  },
  docPickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  docPickerTitle: {
    color: '#f8fafc',
    fontSize: 17,
    fontWeight: '700',
  },
  docPickerSubtitle: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2,
  },
  docPickerCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  docPickerCloseText: {
    color: '#94a3b8',
    fontSize: 15,
    fontWeight: 'bold',
  },
  docPickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginVertical: 3,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  docPickerItemSelected: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    borderColor: 'rgba(59, 130, 246, 0.35)',
    borderWidth: 1,
  },
  docPickerItemTitle: {
    color: '#e2e8f0',
    fontSize: 15,
    fontWeight: '600',
  },
  docPickerItemTitleActive: {
    color: '#60a5fa',
    fontWeight: '700',
  },
  docPickerItemSubtitle: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2,
  },
  docPickerCheckCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#3b82f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docPickerCheckmark: {
    color: '#fff',
    fontSize: 13,
    fontWeight: 'bold',
  },
  docPickerRadioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#475569',
  },
  usdHelpCard: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
    marginBottom: 14,
  },
  usdHelpCardTitle: {
    color: '#34d399',
    fontSize: 14,
    fontWeight: '700',
  },
  usdHelpCardText: {
    color: '#cbd5e1',
    fontSize: 12.5,
    lineHeight: 17,
  },
  usdChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  usdChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  usdChipActive: {
    borderColor: '#10b981',
    backgroundColor: 'rgba(16, 185, 129, 0.2)',
  },
  usdChipText: {
    color: '#94a3b8',
    fontSize: 12,
  },
  usdChipTextActive: {
    color: '#34d399',
    fontWeight: '700',
  },
});
