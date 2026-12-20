import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  ScrollView,
  RefreshControl,
  Share,
  Platform,
  Keyboard,
  KeyboardAvoidingView,
  Image
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from '@react-navigation/native';
import { governanceApi, authApi, loansApi, baseURL } from '../api/client';
import ScreenTitle from '../components/ScreenTitle';
import { OrgContext } from '../context/OrgContext';
import { subscribeRealtime } from '../utils/realtime';
import { getErrorMessage, isNetworkError } from '../utils/errors';
import theme from '../utils/theme';
import { OfflineEmptyState, OfflineNotice } from '../components/OfflineNotice';

export default function AssemblyScreen({ embedded = false, focusProposalId = null, focusProposalTs = null }) {
  const lastHandledProposalTsRef = React.useRef(null);
  const { activeOrg, loading: orgLoading, isOffline, setIsOffline, retryConnection } = React.useContext(OrgContext);
  const [currentUser, setCurrentUser] = useState(null);
  const [connectionError, setConnectionError] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  // Período de gracia de la mutual
  const [isGraceActive, setIsGraceActive] = useState(false);
  const [graceTimeLeft, setGraceTimeLeft] = useState('');

  useEffect(() => {
    if (!activeOrg?.grace_period_ends_at) {
      setIsGraceActive(false);
      setGraceTimeLeft('');
      return;
    }

    const checkGrace = () => {
      const now = new Date();
      const raw = activeOrg.grace_period_ends_at;
      const endsAtStr = raw.endsWith('Z') ? raw : raw + 'Z';
      const endsAt = new Date(endsAtStr);
      const diff = endsAt - now;

      if (diff <= 0) {
        setIsGraceActive(false);
        setGraceTimeLeft('');
      } else {
        setIsGraceActive(true);
        const h = Math.floor(diff / (1000 * 60 * 60));
        const m = Math.floor((diff / 1000 / 60) % 60);
        const s = Math.floor((diff / 1000) % 60);
        setGraceTimeLeft(`${h}h ${m}m ${s}s`);
      }
    };

    checkGrace();
    const interval = setInterval(checkGrace, 1000);
    return () => clearInterval(interval);
  }, [activeOrg?.grace_period_ends_at]);

  // Visor de Imágenes / Adjuntos del Foro
  const [receiptViewerVisible, setReceiptViewerVisible] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageError, setImageError] = useState(false);

  const serverUrl = (baseURL || '').replace('/api/v1', '');

  const getFullUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    const cleanPath = url.startsWith('/') ? url : `/${url}`;
    return `${serverUrl}${cleanPath}`;
  };

  const openImageViewer = (imgUrl, title = 'Adjunto de la Asamblea', extraInfo = {}) => {
    if (!imgUrl) return;
    const fullUrl = getFullUrl(imgUrl);
    setSelectedReceipt({
      url: fullUrl,
      title: title,
      author: extraInfo.author,
      date: extraInfo.date,
    });
    setImageLoading(true);
    setImageError(false);
    setReceiptViewerVisible(true);
  };

  const formatRemainingTime = (seconds) => {
    if (seconds === undefined || seconds === null) return '';
    if (seconds <= 0) return 'Plazo concluido';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);

    if (d > 0) {
      return h > 0 ? `${d}d ${h}h restantes` : `${d}d restantes`;
    }
    if (h > 0) {
      return m > 0 ? `${h}h ${m}m restantes` : `${h}h restantes`;
    }
    return `${Math.max(1, m)}m restantes`;
  };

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

  // Propuestas y pestañas
  const [activeTab, setActiveTab] = useState('activas'); // 'activas' | 'historial'
  const [propuestas, setPropuestas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Modales
  const [selectedProposal, setSelectedProposal] = useState(null);
  const [proposalDetail, setProposalDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showVotingRules, setShowVotingRules] = useState(false);
  const [showAssemblyRules, setShowAssemblyRules] = useState(false);
  const [showProposeMenu, setShowProposeMenu] = useState(false);

  // Modal Proponer Ingreso
  const [showIngresoModal, setShowIngresoModal] = useState(false);
  const [candidateName, setCandidateName] = useState('');
  const [candidateRelation, setCandidateRelation] = useState('');
  const [candidatePhone, setCandidatePhone] = useState('');
  const [justificacionIngreso, setJustificacionIngreso] = useState('');
  const [submittingIngreso, setSubmittingIngreso] = useState(false);
  const [createdInvite, setCreatedInvite] = useState(null);

  // Modal Proponer Expulsión
  const [showExpulsionModal, setShowExpulsionModal] = useState(false);
  const [expulsables, setExpulsables] = useState([]);
  const [selectedExpulsableId, setSelectedExpulsableId] = useState(null);
  const [motivoExpulsion, setMotivoExpulsion] = useState('');
  const [submittingExpulsion, setSubmittingExpulsion] = useState(false);

  // Rate Limiting / Throttle Status
  const [throttleStatus, setThrottleStatus] = useState(null);

  // Formulario Defensa (acusado)
  const [defenseInput, setDefenseInput] = useState('');
  const [submittingDefense, setSubmittingDefense] = useState(false);

  // Foro de debate / comentarios de asamblea
  const [comments, setComments] = useState([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentStance, setCommentStance] = useState('opinión');
  const [commentAttachment, setCommentAttachment] = useState(null);
  const [submittingComment, setSubmittingComment] = useState(false);
  const [replyingTo, setReplyingTo] = useState(null);
  const commentInputRef = useRef(null);
  const detailScrollRef = useRef(null);

  // Votación
  const [submittingVote, setSubmittingVote] = useState(false);
  const [closingProposal, setClosingProposal] = useState(false);

  // Cargar usuario actual
  const fetchUser = async () => {
    try {
      const u = await authApi.me();
      setCurrentUser(u);
    } catch (e) {
      console.warn('Error fetching user in AssemblyScreen', e);
    }
  };

  // Cargar propuestas desde caché local de inmediato
  const loadCachedPropuestas = async (orgId) => {
    if (!orgId) return;
    try {
      const cached = await AsyncStorage.getItem(`cached_asambleas_${orgId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setPropuestas(parsed);
        }
      }
    } catch (_) {}
  };

  // Cargar propuestas
  const fetchPropuestas = async (isRefresh = false) => {
    if (!activeOrg?.id) return;
    try {
      if (isRefresh) setRefreshing(true);
      else if (propuestas.length === 0) setLoading(true);
      setConnectionError(false);

      // Si aún no tenemos propuestas en memoria, cargar de caché de inmediato
      if (propuestas.length === 0) {
        await loadCachedPropuestas(activeOrg.id);
      }

      const data = await governanceApi.getPropuestas();
      if (Array.isArray(data)) {
        setPropuestas(data);
        AsyncStorage.setItem(`cached_asambleas_${activeOrg.id}`, JSON.stringify(data)).catch(() => {});
      }
      if (setIsOffline) setIsOffline(false);

      // Consultar estado de enfriamiento y límites de propuestas
      governanceApi.getThrottleStatus().then(st => setThrottleStatus(st)).catch(() => {});
    } catch (e) {
      setConnectionError(true);
      if (isNetworkError(e) && setIsOffline) setIsOffline(true);
      // Rescatar siempre de caché en caso de error
      await loadCachedPropuestas(activeOrg.id);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleRetryAsambleas = async () => {
    setRetrying(true);
    try {
      await fetchPropuestas();
      if (retryConnection) await retryConnection();
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => {
    fetchUser();
  }, []);

  useEffect(() => {
    if (activeOrg?.id) {
      loadCachedPropuestas(activeOrg.id);
      fetchPropuestas();
    } else if (!orgLoading) {
      setLoading(false);
    }
  }, [activeOrg?.id, orgLoading]);

  useFocusEffect(
    useCallback(() => {
      if (activeOrg?.id) {
        loadCachedPropuestas(activeOrg.id);
        fetchPropuestas();
      }
    }, [activeOrg?.id])
  );

  // Suscripción WebSocket a eventos de gobernanza
  useEffect(() => {
    if (!activeOrg?.id) return;
    const unsubscribe = subscribeRealtime((event) => {
      const type = event?.type;
      if (
        type === 'PROPUESTA_CREADA' ||
        type === 'PROPUESTA_APROBADA' ||
        type === 'PROPUESTA_ACTUALIZADA' ||
        type === 'VOTO_EMITIDO' ||
        type === 'DEFENSA_PUBLICADA' ||
        type === 'PROPUESTA_RESUELTA' ||
        type === 'PROPUESTA_COMENTADA' ||
        type === 'MIEMBRO_INGRESADO' ||
        type === 'RECONNECTED'
      ) {
        fetchPropuestas(true);
        if (selectedProposal && event.payload?.proposal_id === selectedProposal.id) {
          openProposalDetail({ id: selectedProposal.id });
        }
      }
    });
    return unsubscribe;
  }, [activeOrg?.id, selectedProposal?.id]);

  // Compartir enlace por WhatsApp / Mensajería
  const handleShareInvite = async (token, name, codeFormatted) => {
    try {
      let inviteUrl = '';
      if (!__DEV__ && process.env.EXPO_PUBLIC_INVITE_URL_BASE) {
        inviteUrl = `${process.env.EXPO_PUBLIC_INVITE_URL_BASE}${token}`;
      } else {
        inviteUrl = Linking.createURL(`join/${token}`);
      }
      const code = codeFormatted || token;
      const targetName = name ? ` ${name}` : '';
      const shareMessage = `¡Hola${targetName}! 👋\n\n¡Has sido aprobado para unirte a nuestra Mutual Familiar en la app MutualFam 🤝!\n\n1️⃣ Abre este enlace e instala la app:\n${inviteUrl}\n\n2️⃣ O ingresa con este código de invitación:\n*${code}*\n\n⏱️ Este código de invitación es válido por 15 días. ¡Bienvenido a la mutual!`;

      await Share.share(
        Platform.OS === 'ios'
          ? { message: shareMessage, url: inviteUrl }
          : { message: shareMessage }
      );
    } catch (e) {
      console.warn('Error sharing invite', e);
    }
  };

  const handleCopyCode = async (code) => {
    try {
      await Clipboard.setStringAsync(code);
      Alert.alert('Copiado', `El código ${code} ha sido copiado al portapapeles.`);
    } catch (e) {
      console.warn('Error copying code', e);
    }
  };

  // Cargar miembros expulsables
  const fetchExpulsables = async () => {
    try {
      const list = await governanceApi.getMiembrosExpulsables();
      setExpulsables(list);
    } catch (e) {
      console.warn('Error fetching expulsables', e);
    }
  };

  // Cargar comentarios del debate
  const fetchComments = async (propId) => {
    try {
      setLoadingComments(true);
      const list = await governanceApi.getComentarios(propId);
      setComments(list);
    } catch (e) {
      console.warn('Error fetching comments', e);
    } finally {
      setLoadingComments(false);
    }
  };

  // Cargar comentarios silenciosamente para polling en tiempo real
  const fetchCommentsSilent = async (propId) => {
    try {
      const list = await governanceApi.getComentarios(propId);
      if (Array.isArray(list)) {
        setComments((prev) => {
          if (
            list.length !== prev.length ||
            list.some((item, idx) => item.id !== prev[idx]?.id || item.content !== prev[idx]?.content)
          ) {
            return list;
          }
          return prev;
        });
      }
    } catch (e) {
      // Silencioso para polling continuo
    }
  };

  // Polling silencioso en tiempo real mientras el detalle de la asamblea esté abierto
  useEffect(() => {
    let interval = null;
    if (showDetailModal && proposalDetail?.id) {
      interval = setInterval(() => {
        fetchCommentsSilent(proposalDetail.id);
      }, 3000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [showDetailModal, proposalDetail?.id]);

  // Responder a un autor específico con mención @
  const handleReplyToAuthor = (authorName) => {
    if (!authorName) return;
    const cleanName = authorName.trim();
    const mention = `@${cleanName} `;
    setReplyingTo(cleanName);
    setCommentText((prev) => {
      if (prev.includes(`@${cleanName}`)) return prev;
      return prev ? `${mention}${prev}` : mention;
    });
    setTimeout(() => {
      commentInputRef.current?.focus();
      detailScrollRef.current?.scrollToEnd({ animated: true });
    }, 150);
  };

  // Renderizar contenido de comentario destacando menciones @
  const renderCommentContent = (content) => {
    if (!content) return null;
    const authorNames = Array.from(new Set(comments.map((c) => c.author_name).filter(Boolean)));
    const patterns = authorNames
      .sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const patternStr = patterns.length > 0
      ? `(@(?:${patterns.join('|')}|[A-Za-z0-9_]+))`
      : '(@[A-Za-z0-9_]+)';
    const regex = new RegExp(patternStr, 'g');
    const parts = content.split(regex);
    if (!parts || parts.length <= 1) {
      return <Text style={styles.commentContent}>{content}</Text>;
    }
    return (
      <Text style={styles.commentContent}>
        {parts.map((part, idx) => {
          if (part && part.startsWith('@')) {
            return (
              <Text key={idx} style={styles.mentionHighlight}>
                {part}
              </Text>
            );
          }
          return part;
        })}
      </Text>
    );
  };

  // Publicar comentario o intervención en el foro
  const handleSendComment = async () => {
    if (!proposalDetail) return;
    const text = commentText.trim();
    if (!text && !commentAttachment) {
      Alert.alert('Mensaje requerido', 'Por favor escribe tu opinión o adjunta una imagen.');
      return;
    }

    setSubmittingComment(true);
    try {
      let finalAttachmentUrl = null;
      let finalAttachmentType = null;
      if (commentAttachment?.uri) {
        const uploadRes = await loansApi.uploadFile(commentAttachment.uri);
        finalAttachmentUrl = uploadRes.url || uploadRes.file_url;
        finalAttachmentType = commentAttachment.type || 'image';
      }

      await governanceApi.agregarComentario(proposalDetail.id, {
        content: text || 'Imagen adjunta',
        stance: commentStance,
        attachment_url: finalAttachmentUrl,
        attachment_type: finalAttachmentType
      });

      setCommentText('');
      setReplyingTo(null);
      setCommentAttachment(null);
      await fetchComments(proposalDetail.id);
    } catch (e) {
      Alert.alert('Error', getErrorMessage(e, 'No se pudo publicar tu comentario'));
    } finally {
      setSubmittingComment(false);
    }
  };

  // Adjuntar imagen para el foro de la asamblea (homologado con comprobantes)
  const pickCommentImage = async (crop = false) => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permiso requerido', 'Se requiere acceso a la galería.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: crop,
        quality: 0.8,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        setCommentAttachment({ uri: res.assets[0].uri, type: 'image' });
      }
    } catch (e) {
      console.warn('Error picking image for comment', e);
      Alert.alert('Error', 'No se pudo seleccionar o procesar la imagen de la galería.');
    }
  };

  const takeCommentPhoto = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permiso requerido', 'Se requiere acceso a la cámara.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.8,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        setCommentAttachment({ uri: res.assets[0].uri, type: 'image' });
      }
    } catch (e) {
      console.warn('Error taking photo for comment', e);
      Alert.alert('Error', 'No se pudo abrir la cámara.');
    }
  };

  const handlePickCommentImage = () => {
    Alert.alert(
      'Adjuntar Foto al Foro',
      '¿Cómo deseas agregar la foto?',
      [
        {
          text: '✂️ Galería (Recortar)',
          onPress: () => pickCommentImage(true),
        },
        {
          text: '🖼️ Galería (Original)',
          onPress: () => pickCommentImage(false),
        },
        {
          text: '📷 Tomar Foto',
          onPress: takeCommentPhoto,
        },
        {
          text: 'Cancelar',
          style: 'cancel',
        },
      ]
    );
  };

  // Abrir modal de detalle
  const openProposalDetail = async (proposal) => {
    setSelectedProposal(proposal);
    setShowDetailModal(true);
    setShowVotingRules(false);
    setLoadingDetail(true);
    setCommentText('');
    setReplyingTo(null);
    setCommentAttachment(null);
    try {
      const [full, commentList] = await Promise.all([
        governanceApi.getPropuesta(proposal.id),
        governanceApi.getComentarios(proposal.id).catch(() => [])
      ]);
      setProposalDetail(full);
      setDefenseInput(full.defense_text || '');
      setComments(commentList);
    } catch (e) {
      Alert.alert('Error', getErrorMessage(e, 'No se pudo cargar el detalle de la propuesta'));
      setShowDetailModal(false);
    } finally {
      setLoadingDetail(false);
    }
  };

  // Abrir detalle automáticamente si el usuario llegó desde una notificación push
  useEffect(() => {
    if (!focusProposalId || !Array.isArray(propuestas) || !propuestas.length) return;
    if (focusProposalTs && lastHandledProposalTsRef.current === focusProposalTs) return;
    const target = propuestas.find((p) => String(p.id) === String(focusProposalId));
    if (target) {
      if (focusProposalTs) lastHandledProposalTsRef.current = focusProposalTs;
      openProposalDetail(target);
    }
  }, [focusProposalId, focusProposalTs, propuestas]);

  // Abrir modal de Proponer Ingreso con validación de límite
  const handleOpenIngresoModal = () => {
    if (throttleStatus && !throttleStatus.can_propose) {
      Alert.alert(
        'Límite de Propuestas',
        throttleStatus.reason || 'Has alcanzado el límite de propuestas permitidas en este momento.'
      );
      return;
    }
    setCreatedInvite(null);
    setShowIngresoModal(true);
  };

  // Abrir modal de Proponer Expulsión con validación de límite
  const handleOpenExpulsionModal = () => {
    if (throttleStatus && !throttleStatus.can_propose) {
      Alert.alert(
        'Límite de Propuestas',
        throttleStatus.reason || 'Has alcanzado el límite de propuestas permitidas en este momento.'
      );
      return;
    }
    fetchExpulsables();
    setShowExpulsionModal(true);
  };

  // Proponer Ingreso
  const handleProponerIngreso = async () => {
    if (!candidateName.trim()) {
      Alert.alert('Atención', 'Ingresa el nombre completo del familiar o candidato.');
      return;
    }
    if (!justificacionIngreso.trim()) {
      Alert.alert('Atención', 'Ingresa una justificación para la propuesta de ingreso.');
      return;
    }

    setSubmittingIngreso(true);
    try {
      const res = await governanceApi.proponerIngreso({
        candidate_name: candidateName.trim(),
        candidate_relation: candidateRelation.trim() || undefined,
        candidate_phone: candidatePhone.trim() || undefined,
        justificacion: justificacionIngreso.trim()
      });

      setCreatedInvite({
        invite_token: res.invite_token,
        invite_code_formatted: res.invite_code_formatted || res.invite_token,
        candidate_name: candidateName.trim(),
        expires_at: res.invite_expires_at,
        status: res.status
      });

      fetchPropuestas(true);
    } catch (e) {
      governanceApi.getThrottleStatus().then(st => setThrottleStatus(st)).catch(() => {});
      Alert.alert('Error', getErrorMessage(e, 'No se pudo proponer el ingreso'));
    } finally {
      setSubmittingIngreso(false);
    }
  };

  // Proponer Expulsión
  const handleProponerExpulsion = async () => {
    if (!selectedExpulsableId) {
      Alert.alert('Atención', 'Selecciona a un miembro de la lista.');
      return;
    }
    if (!motivoExpulsion.trim()) {
      Alert.alert('Atención', 'Ingresa el motivo detallado de la expulsión.');
      return;
    }

    const debateDias = theme.isQA ? '1 día' : '10 días';
    Alert.alert(
      'Confirmar Propuesta de Expulsión',
      `¿Estás seguro de que deseas someter a votación la expulsión de este miembro? Se abrirá un período de ${debateDias} de debate y defensa obligatoria.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sí, Proponer',
          style: 'destructive',
          onPress: async () => {
            setSubmittingExpulsion(true);
            try {
              await governanceApi.proponerExpulsion({
                target_user_id: selectedExpulsableId,
                motivo: motivoExpulsion.trim()
              });
              Alert.alert('Propuesta Registrada', 'Se ha iniciado el proceso de expulsión con fase de debate.');
              setShowExpulsionModal(false);
              setSelectedExpulsableId(null);
              setMotivoExpulsion('');
              fetchPropuestas(true);
            } catch (e) {
              governanceApi.getThrottleStatus().then(st => setThrottleStatus(st)).catch(() => {});
              Alert.alert('Error', getErrorMessage(e, 'No se pudo proponer la expulsión'));
            } finally {
              setSubmittingExpulsion(false);
            }
          }
        }
      ]
    );
  };

  // Emitir Voto
  const handleVotar = async (voto) => {
    if (!proposalDetail) return;

    const typeLower = String(proposalDetail.proposal_type || '').toLowerCase();
    const isExpulsion = typeLower === 'expulsion' || typeLower === 'member_expulsion' || String(proposalDetail.category || '').toUpperCase() === 'EXPULSION' || (proposalDetail.title && proposalDetail.title.toLowerCase().includes('expulsi'));

    let confirmMsg = `¿Deseas registrar tu voto como "${voto.toUpperCase()}"?`;
    if (isExpulsion) {
      if (voto === 'si') {
        confirmMsg = '⚠️ ATENCIÓN: Estás a punto de votar a favor de EXPULSAR al miembro de la mutual familiar. ¿Confirmas tu voto?';
      } else if (voto === 'no') {
        confirmMsg = '🛡️ Estás votando en contra de la expulsión para MANTENER al miembro en la mutual familiar. ¿Confirmas tu voto?';
      } else {
        confirmMsg = '⬜ ¿Deseas registrar tu voto como ABSTENCIÓN en esta propuesta de expulsión?';
      }
    } else if (voto === 'no' && proposalDetail.proposal_type === 'member_admission') {
      confirmMsg = '⚠️ ATENCIÓN: Un voto en contra (NO) en una propuesta de ingreso activará el VETO nominativo del grupo y rechazará la admisión. ¿Confirmas tu voto?';
    }

    Alert.alert(isExpulsion ? 'Confirmar Decisión de Expulsión' : 'Confirmar Voto', confirmMsg, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Confirmar',
        onPress: async () => {
          setSubmittingVote(true);
          try {
            const res = await governanceApi.votar(proposalDetail.id, voto);
            if (res?.proposal_status === 'approved') {
              Alert.alert('🎉 ¡Propuesta Aprobada!', '¡Consenso unánime alcanzado! La asamblea familiar ha aprobado la propuesta exitosamente.');
            } else if (res?.proposal_status === 'rejected') {
              Alert.alert('🚫 Propuesta Rechazada', 'La propuesta ha sido concluida y rechazada por la asamblea.');
            } else {
              Alert.alert('¡Voto Registrado!', `Has votado: ${voto.toUpperCase()}`);
            }
            openProposalDetail({ id: proposalDetail.id });
            fetchPropuestas(true);
          } catch (e) {
            Alert.alert('Error al Votar', getErrorMessage(e, 'No se pudo registrar el voto'));
          } finally {
            setSubmittingVote(false);
          }
        }
      }
    ]);
  };

  // Publicar / Actualizar Defensa
  const handlePublicarDefensa = async () => {
    if (!proposalDetail || !defenseInput.trim()) {
      Alert.alert('Atención', 'Ingresa el texto de tu defensa.');
      return;
    }

    setSubmittingDefense(true);
    try {
      await governanceApi.publicarDefensa(proposalDetail.id, defenseInput.trim());
      Alert.alert('Defensa Publicada', 'Tu defensa ha sido registrada y está visible para todos los miembros.');
      openProposalDetail({ id: proposalDetail.id });
      fetchPropuestas(true);
    } catch (e) {
      Alert.alert('Error', getErrorMessage(e, 'No se pudo registrar la defensa'));
    } finally {
      setSubmittingDefense(false);
    }
  };

  // Cerrar y Computar Resultado
  const handleCerrarPropuesta = async () => {
    if (!proposalDetail) return;
    Alert.alert(
      'Cerrar Propuesta',
      '¿Deseas cerrar la propuesta y calcular el resultado oficial ahora?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Cerrar y Computar',
          onPress: async () => {
            setClosingProposal(true);
            try {
              const res = await governanceApi.cerrarPropuesta(proposalDetail.id);
              Alert.alert(
                res.status === 'approved' ? '🎉 Propuesta Aprobada' : '🚫 Propuesta Rechazada',
                res.status === 'approved'
                  ? 'La propuesta ha sido aprobada exitosamente.'
                  : (res.veto_activated ? `Rechazada por veto nominativo.` : 'La propuesta no alcanzó los votos requeridos.')
              );
              openProposalDetail({ id: proposalDetail.id });
              fetchPropuestas(true);
            } catch (e) {
              Alert.alert('Error al Cerrar', getErrorMessage(e, 'No se pudo cerrar la propuesta'));
            } finally {
              setClosingProposal(false);
            }
          }
        }
      ]
    );
  };

  // Cancelar Invitación de Ingreso
  const handleCancelarIngreso = () => {
    if (!proposalDetail) return;
    Alert.alert(
      '¿Cancelar Invitación?',
      'Se invalidará el código de invitación y la propuesta pasará al historial como ingreso cancelado.',
      [
        { text: 'No, mantener', style: 'cancel' },
        {
          text: 'Sí, cancelar ingreso',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await governanceApi.cancelarIngreso(proposalDetail.id);
              Alert.alert('Ingreso Cancelado', 'La invitación ha sido invalidada y la propuesta se movió al historial.');
              openProposalDetail({ id: proposalDetail.id });
              fetchPropuestas(true);
            } catch (e) {
              Alert.alert('Error', getErrorMessage(e, 'No se pudo cancelar el ingreso'));
            }
          }
        }
      ]
    );
  };

  // Filtrado de propuestas
  const isProposalActive = (p) => {
    if (p.is_active_proposal !== undefined) {
      return Boolean(p.is_active_proposal);
    }
    if (p.proposal_type === 'member_admission' && p.status === 'approved') {
      const hasJoined = Boolean(p.member_joined || p.redeemed_by_name);
      const isCancelled = Boolean(p.admission_cancelled);
      let isExpired = false;
      if (p.invite_expires_at) {
        try {
          isExpired = new Date(p.invite_expires_at) <= new Date();
        } catch (e) {}
      }
      return !hasJoined && !isCancelled && !isExpired;
    }
    return p.status === 'debate' || p.status === 'voting';
  };

  const propuestasFiltradas = propuestas.filter((p) => {
    return activeTab === 'activas' ? isProposalActive(p) : !isProposalActive(p);
  });

  const countActivas = propuestas.filter(isProposalActive).length;
  const countHistorial = propuestas.filter((p) => !isProposalActive(p)).length;

  // Render de tarjeta de propuesta
  const renderProposalCard = ({ item }) => {
    const isAdmission = item.proposal_type === 'member_admission';
    const typeLower = String(item.proposal_type || '').toLowerCase();
    const isExpulsion = typeLower === 'expulsion' || typeLower === 'member_expulsion' || String(item.category || '').toUpperCase() === 'EXPULSION' || (item.title && item.title.toLowerCase().includes('expulsi'));
    const isDebate = item.status === 'debate';
    const isVoting = item.status === 'voting';
    const isApproved = item.status === 'approved';
    const isRejected = item.status === 'rejected';

    const isAuthor = item.is_author ?? (currentUser?.id && item.author_id === currentUser.id);
    const hasJoined = Boolean(item.member_joined || item.redeemed_by_name);
    const isAdmissionCancelled = Boolean(item.admission_cancelled);
    const isWaitingEntry = isAdmission && isApproved && !hasJoined && !isAdmissionCancelled;

    let statusColor = '#f59e0b';
    let statusLabel = '⏳ Debate';
    if (isVoting) {
      statusColor = '#3b82f6';
      statusLabel = '🗳️ Votación';
    } else if (isApproved) {
      if (isWaitingEntry) {
        statusColor = '#0284c7';
        statusLabel = '⏳ Esperando Ingreso';
      } else if (isAdmission && isAdmissionCancelled) {
        statusColor = '#64748b';
        statusLabel = '⏱️ Ingreso Cancelado';
      } else {
        statusColor = isExpulsion ? '#ef4444' : '#10b981';
        statusLabel = isExpulsion ? '⚠️ Miembro Expulsado' : (isAdmission ? '✅ Ingreso Completado' : '✅ Aprobada');
      }
    } else if (isRejected) {
      statusColor = isExpulsion ? '#10b981' : '#ef4444';
      statusLabel = isExpulsion ? '🛡️ Miembro Mantenido' : (item.veto_activated ? '🚫 Vetada' : '❌ Rechazada');
    }

    const totalVotos = (item.votes_yes || 0) + (item.votes_no || 0) + (item.votes_abstain || 0);

    return (
      <TouchableOpacity
        style={styles.proposalCard}
        activeOpacity={0.85}
        onPress={() => openProposalDetail(item)}
      >
        <View style={styles.cardHeaderRow}>
          <View style={[styles.typeBadge, { backgroundColor: isAdmission ? '#0369a1' : '#be123c' }]}>
            <Text style={styles.typeBadgeText}>
              {isAdmission ? '📥 Admisión de Miembro' : '⚠️ Expulsión de Miembro'}
            </Text>
          </View>
          <View style={[styles.statusPill, { borderColor: statusColor }]}>
            <Text style={[styles.statusPillText, { color: statusColor }]}>{statusLabel}</Text>
          </View>
        </View>

        <Text style={styles.cardTitle}>{item.title}</Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaText}>
            👤 Propuesto por: <Text style={styles.metaHighlight}>{item.author_name}</Text>
          </Text>
          {isVoting && (
            <Text style={styles.timerText}>
              ⏱️ {item.time_remaining_seconds > 0 ? formatRemainingTime(item.time_remaining_seconds) : 'Votación concluida'}
            </Text>
          )}
          {isDebate && item.time_remaining_seconds > 0 && (
            <Text style={styles.timerText}>
              💬 Debate ({formatRemainingTime(item.time_remaining_seconds)})
            </Text>
          )}
        </View>

        {/* Datos y Enlace de Invitación para Admisión de Miembro */}
        {isAdmission && (
          <View style={styles.admissionSnippetContainer}>
            {item.candidate_relation ? (
              <Text style={styles.admissionRelationText}>
                🤝 Parentesco: <Text style={{ color: '#f8fafc', fontWeight: '600' }}>{item.candidate_relation}</Text>
              </Text>
            ) : null}

            {hasJoined ? (
              <Text style={styles.redeemedText}>
                👤 Miembro incorporado: <Text style={{ color: '#38bdf8', fontWeight: 'bold' }}>{item.redeemed_by_name || item.candidate_name}</Text>
              </Text>
            ) : isAdmissionCancelled ? (
              <Text style={styles.cancelledAdmissionText}>
                ⏱️ Invitación expirada • Ingreso cancelado por falta de canje en 15 días
              </Text>
            ) : isWaitingEntry ? (
              isAuthor && item.invite_token ? (
                <>
                  <View style={styles.inviteSnippetRow}>
                    <View style={styles.inviteSnippetCodePill}>
                      <Text style={styles.inviteSnippetCodeText}>
                        🔑 {item.invite_code_formatted || item.invite_token}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.shareSnippetBtn}
                      onPress={(e) => {
                        e.stopPropagation();
                        handleShareInvite(
                          item.invite_token,
                          item.candidate_name,
                          item.invite_code_formatted
                        );
                      }}
                    >
                      <Text style={styles.shareSnippetBtnText}>💬 Compartir</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.pendingClaimText}>
                    ⏳ Invitación aprobada válida por 15 días. Comparte el código con el nuevo miembro.
                  </Text>
                </>
              ) : (
                <Text style={styles.pendingClaimText}>
                  ⏳ Aprobada por la asamblea. Código entregado al proponente ({item.author_name}). En espera del ingreso del nuevo miembro.
                </Text>
              )
            ) : (isDebate || isVoting) ? (
              <Text style={styles.pendingAssemblyText}>
                ⚖️ En proceso de asamblea (El enlace se generará una vez aprobado)
              </Text>
            ) : null}
          </View>
        )}

        {/* Resumen de Votos (solo visible a partir de la fase de votación) */}
        {!isDebate ? (
          <View style={styles.voteSummaryContainer}>
            <View style={styles.voteCounter}>
              {isExpulsion ? (
                <>
                  <Text style={styles.voteCounterText}>
                    ⚠️ <Text style={{ color: '#ef4444', fontWeight: 'bold' }}>{item.votes_yes || 0}</Text> Expulsar (Sí)
                  </Text>
                  <Text style={styles.voteCounterText}>
                    🛡️ <Text style={{ color: '#10b981', fontWeight: 'bold' }}>{item.votes_no || 0}</Text> Mantener (No)
                  </Text>
                  <Text style={styles.voteCounterText}>
                    ⬜ <Text style={{ color: '#94a3b8', fontWeight: 'bold' }}>{item.votes_abstain || 0}</Text> Abst.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.voteCounterText}>
                    👍 <Text style={{ color: '#10b981', fontWeight: 'bold' }}>{item.votes_yes || 0}</Text> SÍ
                  </Text>
                  <Text style={styles.voteCounterText}>
                    👎 <Text style={{ color: '#ef4444', fontWeight: 'bold' }}>{item.votes_no || 0}</Text> NO
                  </Text>
                  <Text style={styles.voteCounterText}>
                    ⬜ <Text style={{ color: '#94a3b8', fontWeight: 'bold' }}>{item.votes_abstain || 0}</Text> Abst.
                  </Text>
                </>
              )}
            </View>

            {item.my_vote && (() => {
              const mv = String(item.my_vote).toLowerCase();
              const isSi = mv === 'si' || mv === 'yes';
              const isNo = mv === 'no';
              const isAbst = mv === 'abstencion' || mv === 'abstain';

              const voteBg = isExpulsion
                ? (isSi ? 'rgba(239, 68, 68, 0.25)' : isNo ? 'rgba(16, 185, 129, 0.25)' : 'rgba(56, 189, 248, 0.25)')
                : (isSi ? 'rgba(16, 185, 129, 0.25)' : isNo ? 'rgba(239, 68, 68, 0.25)' : 'rgba(56, 189, 248, 0.25)');

              const voteBorder = isExpulsion
                ? (isSi ? '#ef4444' : isNo ? '#10b981' : '#38bdf8')
                : (isSi ? '#10b981' : isNo ? '#ef4444' : '#38bdf8');

              const voteTextColor = isExpulsion
                ? (isSi ? '#f87171' : isNo ? '#34d399' : '#38bdf8')
                : (isSi ? '#34d399' : isNo ? '#f87171' : '#38bdf8');

              const voteLabel = isExpulsion
                ? (isSi ? '⚠️ Sí, expulsar' : isNo ? '🛡️ No, mantener' : '⬜ Abst.')
                : (isSi ? '👍 SÍ' : isNo ? '👎 NO' : '⬜ Abst.');

              return (
                <View style={[styles.myVoteBadge, { backgroundColor: voteBg, borderColor: voteBorder, borderWidth: 1 }]}>
                  <Text style={styles.myVoteText}>
                    Tu voto: <Text style={{ fontWeight: 'bold', color: voteTextColor }}>{voteLabel}</Text>
                  </Text>
                </View>
              );
            })()}
          </View>
        ) : (
          <View style={styles.voteSummaryContainer}>
            <Text style={{ color: '#94a3b8', fontSize: 12, fontStyle: 'italic' }}>
              💬 En debate • Votación aún no iniciada
            </Text>
          </View>
        )}

        {/* Banner de veto si aplica */}
        {item.veto_activated && item.vetantes_names?.length > 0 && (
          <View style={styles.vetoBanner}>
            <Text style={styles.vetoBannerText}>
              🚫 Vetada nominativamente por: {item.vetantes_names.join(', ')}
            </Text>
          </View>
        )}

        <View style={styles.cardFooter}>
          <View
            style={[
              styles.primaryVoteActionBtn,
              isVoting
                ? (!item.my_vote
                    ? styles.primaryVoteActionBtnPending
                    : styles.primaryVoteActionBtnVoted)
                : isDebate
                ? styles.primaryVoteActionBtnDebate
                : isWaitingEntry
                ? (isAuthor ? styles.primaryVoteActionBtnWaitingAuthor : styles.primaryVoteActionBtnWaitingOther)
                : styles.primaryVoteActionBtnClosed,
            ]}
          >
            <Text style={styles.voteActionBtnIcon}>
              {isVoting ? '🗳️' : isDebate ? '💬' : isWaitingEntry ? (isAuthor ? '🔑' : '⏳') : '📜'}
            </Text>
            <Text
              style={[
                styles.primaryVoteActionText,
                isVoting
                  ? (!item.my_vote
                      ? styles.primaryVoteActionTextPending
                      : styles.primaryVoteActionTextVoted)
                  : isDebate
                  ? styles.primaryVoteActionTextDebate
                  : isWaitingEntry
                  ? (isAuthor ? styles.primaryVoteActionTextWaitingAuthor : styles.primaryVoteActionTextWaitingOther)
                  : styles.primaryVoteActionTextClosed,
              ]}
            >
              {isVoting
                ? (!item.my_vote
                    ? 'Ver y Votar (Voto Pendiente) →'
                    : 'Ver y Votar →')
                : isDebate
                ? 'Ver y Participar en Debate →'
                : isWaitingEntry
                ? (isAuthor ? 'Ver Invitación y Compartir →' : 'Ver Detalle de Asamblea →')
                : 'Ver Detalle de Asamblea →'}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (!activeOrg?.id) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.emptyText}>
          Selecciona una mutual en la barra superior para acceder a la Asamblea.
        </Text>
      </View>
    );
  }

  if (isGraceActive) {
    return (
      <View style={[styles.container, embedded && { paddingHorizontal: 0, backgroundColor: 'transparent' }]}>
        {!embedded && <ScreenTitle title="🏛️ Asamblea Familiar" />}
        <ScrollView style={{ flex: 1, marginTop: 8 }} showsVerticalScrollIndicator={false}>
          <View style={styles.graceLockedCard}>
            <View style={styles.graceLockedIconBox}>
              <Text style={styles.graceLockedIcon}>🏛️</Text>
              <View style={styles.graceLockedBadge}>
                <Ionicons name="lock-closed" size={14} color="#0f172a" />
              </View>
            </View>
            <Text style={styles.graceLockedTitle}>Asamblea Inhabilitada</Text>
            <Text style={styles.graceLockedSubtitle}>
              La Asamblea Familiar se encuentra inhabilitada durante el período de gracia de 24 horas de la mutual.
            </Text>

            <View style={styles.graceLockedNotice}>
              <Ionicons name="information-circle-outline" size={20} color="#38bdf8" style={{ marginRight: 8, marginTop: 2 }} />
              <Text style={styles.graceLockedNoticeText}>
                Durante este período, el fundador puede invitar directamente a sus familiares desde la sección Miembros sin necesidad de someterlos a asamblea.
              </Text>
            </View>

            {graceTimeLeft ? (
              <View style={styles.graceLockedTimerContainer}>
                <Ionicons name="time-outline" size={18} color="#fbbf24" style={{ marginRight: 6 }} />
                <Text style={styles.graceLockedTimerLabel}>Fin del período de gracia en:</Text>
                <Text style={styles.graceLockedTimerValue}>{graceTimeLeft}</Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>
    );
  }

  const renderAssemblyHeader = () => (
    <View>
      {/* Indicador de límite o enfriamiento contra spam */}
      {throttleStatus && !throttleStatus.can_propose && (
        <View style={styles.throttleNoticeContainer}>
          <Text style={styles.throttleNoticeIcon}>⏱️</Text>
          <Text style={styles.throttleNoticeText}>
            {throttleStatus.reason}
          </Text>
        </View>
      )}

      {/* Barra superior compacta homologada con Préstamos y Colectas */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#f8fafc', fontSize: 16, fontWeight: '700' }}>🏛️ Propuestas</Text>
          <Text style={{ color: '#94a3b8', fontSize: 11 }}>Debate y votaciones de la mutual</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              backgroundColor: showAssemblyRules ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
              borderWidth: 1,
              borderColor: '#38bdf8',
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 8,
            }}
            onPress={() => setShowAssemblyRules(!showAssemblyRules)}
            activeOpacity={0.75}
          >
            <Ionicons name="information-circle-outline" size={14} color="#38bdf8" />
            <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '700' }}>Reglas</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: theme.accent || '#3b82f6',
              paddingVertical: 6,
              paddingHorizontal: 12,
              borderRadius: 8,
            }}
            onPress={() => setShowProposeMenu(true)}
            activeOpacity={0.8}
          >
            <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '700' }}>+ Proponer</Text>
          </TouchableOpacity>
        </View>
      </View>

      {showAssemblyRules && (
        <View style={styles.assemblyRulesCard}>
          <View style={styles.ruleItem}>
            <Text style={styles.ruleItemTitle}>👥 Regla de Admisión de Nuevos Miembros:</Text>
            <Text style={styles.ruleItemDesc}>
              • Supermayoría calificada: Requiere ≥75% de votos SÍ sobre el <Text style={{ fontWeight: '700', color: '#f8fafc' }}>censo total de miembros activos</Text>.{"\n"}
              • Consenso con Veto: Un solo voto NO (veto) anula y rechaza la admisión. Si los miembros no participan, la propuesta no se aprueba.
            </Text>
          </View>

          <View style={[styles.ruleItem, { marginTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)', paddingTop: 8 }]}>
            <Text style={[styles.ruleItemTitle, { color: '#f87171' }]}>⚠️ Regla de Expulsión (Blindaje Anti-Ausencias):</Text>
            <Text style={styles.ruleItemDesc}>
              • <Text style={{ fontWeight: '700', color: '#f8fafc' }}>Quórum mínimo obligatorio de ≥75%</Text> de miembros habilitados (excluyendo al acusado). Si no se alcanza la participación, la propuesta caduca sin sanción.{"\n"}
              • Requiere supermayoría de ≥75% de votos SÍ sobre el <Text style={{ fontWeight: '700', color: '#f8fafc' }}>censo total habilitado</Text>. No es posible expulsar aprovechando ausencias temporales.
            </Text>
          </View>

          <View style={[styles.ruleItem, { marginTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.08)', paddingTop: 8 }]}>
            <Text style={[styles.ruleItemTitle, { color: '#38bdf8' }]}>🏛️ Propuestas Ordinarias:</Text>
            <Text style={styles.ruleItemDesc}>
              • Quórum mínimo del 20% y mayoría absoluta (&gt;50% de los votos) para resoluciones generales.
            </Text>
          </View>
        </View>
      )}

      {/* Tabs Activas vs Historial */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'activas' && styles.tabButtonActive]}
          onPress={() => setActiveTab('activas')}
        >
          <Text style={[styles.tabButtonText, activeTab === 'activas' && styles.tabButtonTextActive]}>
            {countActivas > 0 ? `Activas (${countActivas})` : 'Activas'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'historial' && styles.tabButtonActive]}
          onPress={() => setActiveTab('historial')}
        >
          <Text style={[styles.tabButtonText, activeTab === 'historial' && styles.tabButtonTextActive]}>
            {countHistorial > 0 ? `Historial (${countHistorial})` : 'Historial'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Aviso claro si hay votaciones pendientes del socio */}
      {(() => {
        if (activeTab !== 'activas') return null;
        const pendingVotes = propuestasFiltradas.filter(
          (p) => (p.status || '').toLowerCase() === 'voting' && !p.my_vote && !p.user_voted
        );
        if (pendingVotes.length === 0) return null;
        return (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              borderColor: 'rgba(16, 185, 129, 0.38)',
              borderWidth: 1,
              borderRadius: 10,
              paddingVertical: 9,
              paddingHorizontal: 12,
              marginBottom: 10,
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 16 }}>🗳️</Text>
            <Text style={{ flex: 1, color: '#a7f3d0', fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
              Tienes {pendingVotes.length} votación{pendingVotes.length > 1 ? 'es' : ''} abierta{pendingVotes.length > 1 ? 's' : ''}. Toca una tarjeta abajo para emitir tu voto.
            </Text>
          </View>
        );
      })()}

      {/* Aviso Offline */}
      {(isOffline || connectionError) && propuestasFiltradas.length > 0 ? (
        <OfflineNotice
          message="Sin conexión de red · Mostrando asambleas guardadas"
          onRetry={handleRetryAsambleas}
          loading={retrying}
        />
      ) : null}
    </View>
  );

  return (
    <View style={[styles.container, embedded && { paddingHorizontal: 0, backgroundColor: 'transparent' }]}>
      {!embedded && <ScreenTitle title="🏛️ Asamblea Familiar" />}

      {/* Lista de propuestas con encabezado desplazable para maximizar el área visible */}
      <FlatList
        data={loading ? [] : propuestasFiltradas}
        keyExtractor={(item) => item.id.toString()}
        renderItem={renderProposalCard}
        ListHeaderComponent={renderAssemblyHeader()}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 60, flexGrow: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchPropuestas(true)}
            tintColor={theme.accent || '#10b981'}
          />
        }
        ListEmptyComponent={
          loading ? (
            <View style={{ paddingVertical: 40, alignItems: 'center' }}>
              <ActivityIndicator size="large" color={theme.accent || '#10b981'} />
            </View>
          ) : (isOffline || connectionError) ? (
            <OfflineEmptyState
              title="Sin conexión de red"
              message="No se pudieron cargar las propuestas de asamblea. Tus datos están seguros y no se han eliminado. Por favor, intenta de nuevo cuando tengas conexión."
              onRetry={handleRetryAsambleas}
              loading={retrying}
            />
          ) : (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyIcon}>🏛️</Text>
              <Text style={styles.emptyTitle}>
                {activeTab === 'activas' ? 'No hay propuestas en debate o votación' : 'No hay propuestas en el historial'}
              </Text>
              <Text style={styles.emptySubtext}>
                {activeTab === 'activas'
                  ? 'Cualquier miembro activo puede proponer nuevos ingresos o temas a la asamblea.'
                  : 'Las decisiones aprobadas o rechazadas aparecerán aquí.'}
              </Text>
            </View>
          )
        }
      />

      {/* Modal Selector: ¿Qué deseas proponer? */}
      <Modal
        visible={showProposeMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowProposeMenu(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowProposeMenu(false)}
        >
          <View
            style={[styles.modalContent, { padding: 20 }]}
            onStartShouldSetResponder={() => true}
          >
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>🏛️ Nueva Propuesta</Text>
              <TouchableOpacity onPress={() => setShowProposeMenu(false)}>
                <Text style={styles.closeButtonText}>✕</Text>
              </TouchableOpacity>
            </View>
            <Text style={{ color: '#94a3b8', fontSize: 13, marginBottom: 14 }}>
              Selecciona el tipo de propuesta que deseas someter a la asamblea:
            </Text>

            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                backgroundColor: 'rgba(2, 132, 199, 0.14)',
                borderWidth: 1,
                borderColor: 'rgba(56, 189, 248, 0.4)',
                borderRadius: 12,
                padding: 14,
                marginBottom: 10,
              }}
              onPress={() => {
                setShowProposeMenu(false);
                handleOpenIngresoModal();
              }}
              activeOpacity={0.8}
            >
              <Text style={{ fontSize: 22 }}>📥</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#f8fafc', fontSize: 15, fontWeight: '700' }}>Proponer Ingreso</Text>
                <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 2 }}>
                  Postular a un nuevo familiar o miembro para debate y votación.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#38bdf8" />
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                backgroundColor: 'rgba(239, 68, 68, 0.10)',
                borderWidth: 1,
                borderColor: 'rgba(239, 68, 68, 0.35)',
                borderRadius: 12,
                padding: 14,
              }}
              onPress={() => {
                setShowProposeMenu(false);
                handleOpenExpulsionModal();
              }}
              activeOpacity={0.8}
            >
              <Text style={{ fontSize: 22 }}>⚠️</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#fca5a5', fontSize: 15, fontWeight: '700' }}>Proponer Expulsión</Text>
                <Text style={{ color: '#94a3b8', fontSize: 12, marginTop: 2 }}>
                  Iniciar proceso formal de revocación con derecho a defensa.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#f87171" />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ======================================================== */}
      {/* MODAL DETALLE Y VOTACIÓN                                 */}
      {/* ======================================================== */}
      <Modal visible={showDetailModal} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            {loadingDetail || !proposalDetail ? (
              <View style={{ padding: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#3b82f6" />
                <Text style={{ color: '#94a3b8', marginTop: 12 }}>Cargando detalle de asamblea...</Text>
              </View>
            ) : (
              <ScrollView
                ref={detailScrollRef}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ flexGrow: 1, paddingBottom: keyboardVisible ? 35 : 15 }}
              >
                {/* Header Modal */}
                <View style={styles.modalHeaderRow}>
                  <View style={[styles.typeBadge, { backgroundColor: proposalDetail.proposal_type === 'member_admission' ? '#0369a1' : '#be123c' }]}>
                    <Text style={styles.typeBadgeText}>
                      {proposalDetail.proposal_type === 'member_admission' ? '📥 Ingreso' : '⚠️ Expulsión'}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => {
                    setShowDetailModal(false);
                    setReplyingTo(null);
                  }}>
                    <Text style={styles.closeButtonText}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.modalTitle}>{proposalDetail.title}</Text>

                {/* Fase y tiempo */}
                {(() => {
                  const typeLower = String(proposalDetail.proposal_type || '').toLowerCase();
                  const isExpulsion = typeLower === 'expulsion' || typeLower === 'member_expulsion' || String(proposalDetail.category || '').toUpperCase() === 'EXPULSION' || (proposalDetail.title && proposalDetail.title.toLowerCase().includes('expulsi'));

                  return (
                    <View style={[
                      styles.phaseAlert,
                      proposalDetail.status === 'approved' && isExpulsion && {
                        borderColor: '#ef4444',
                        backgroundColor: 'rgba(239, 68, 68, 0.12)'
                      },
                      proposalDetail.status === 'rejected' && isExpulsion && {
                        borderColor: '#10b981',
                        backgroundColor: 'rgba(16, 185, 129, 0.12)'
                      }
                    ]}>
                      <Text style={[
                        styles.phaseAlertTitle,
                        proposalDetail.status === 'approved' && isExpulsion && { color: '#ef4444' },
                        proposalDetail.status === 'rejected' && isExpulsion && { color: '#10b981' }
                      ]}>
                        {isExpulsion
                          ? (proposalDetail.status === 'approved' ? '⚠️ Expulsión Aprobada' : proposalDetail.status === 'rejected' ? '🛡️ Expulsión Rechazada' : proposalDetail.phase_label)
                          : proposalDetail.phase_label}
                      </Text>
                      {proposalDetail.status === 'voting' ? (
                        <Text style={styles.phaseAlertSub}>
                          {proposalDetail.time_remaining_seconds > 0
                            ? `⏱️ Tiempo restante: ${formatRemainingTime(proposalDetail.time_remaining_seconds)}`
                            : '⏱️ Plazo concluido • Votación lista para computar resolución'}
                        </Text>
                      ) : proposalDetail.status === 'debate' ? (
                        <Text style={styles.phaseAlertSub}>
                          {proposalDetail.time_remaining_seconds > 0
                            ? `💬 Tiempo de debate: ${formatRemainingTime(proposalDetail.time_remaining_seconds)}`
                            : '💬 Deliberación concluida • Pasando a votación'}
                        </Text>
                      ) : proposalDetail.status === 'approved' ? (
                        <Text style={[styles.phaseAlertSub, { color: isExpulsion ? '#f87171' : '#34d399' }]}>
                          {isExpulsion
                            ? '⚠️ Miembro expulsado por la asamblea familiar'
                            : '✅ Propuesta aprobada por la asamblea familiar'}
                        </Text>
                      ) : proposalDetail.status === 'rejected' ? (
                        <Text style={[styles.phaseAlertSub, { color: isExpulsion ? '#34d399' : '#f87171' }]}>
                          {isExpulsion
                            ? (proposalDetail.extra_fields?.rejection_reason || proposalDetail.rejection_reason
                                ? `🛡️ El miembro permanece en la mutual (${proposalDetail.extra_fields?.rejection_reason || proposalDetail.rejection_reason})`
                                : '🛡️ El miembro permanece en la mutual (expulsión no aprobada)')
                            : (proposalDetail.veto_activated
                                ? '🚫 Propuesta rechazada por veto nominativo'
                                : '❌ Propuesta no aprobada por la asamblea')}
                        </Text>
                      ) : null}
                    </View>
                  );
                })()}

                {/* Info Justificación / Motivo */}
                <View style={styles.sectionCard}>
                  <Text style={styles.sectionHeader}>Motivo / Justificación:</Text>
                  <Text style={styles.sectionBody}>{proposalDetail.content}</Text>
                  {proposalDetail.candidate_relation ? (
                    <Text style={styles.proposerNote}>🤝 Parentesco / Vínculo: {proposalDetail.candidate_relation}</Text>
                  ) : null}
                  <Text style={styles.proposerNote}>👤 Propuesto por: {proposalDetail.author_name}</Text>
                </View>

                {/* ======================================================== */}
                {/* 1. SECCIÓN DE VOTACIÓN DIRECTA (Si está en Votación)    */}
                {/* ======================================================== */}
                {proposalDetail.status === 'voting' && (() => {
                  const typeLower = String(proposalDetail.proposal_type || '').toLowerCase();
                  const isExpulsion = typeLower === 'expulsion' || typeLower === 'member_expulsion' || String(proposalDetail.category || '').toUpperCase() === 'EXPULSION' || (proposalDetail.title && proposalDetail.title.toLowerCase().includes('expulsi'));
                  const targetName = proposalDetail.target_member_name || (proposalDetail.title && proposalDetail.title.startsWith('Expulsión de ') ? proposalDetail.title.replace('Expulsión de ', '').trim() : null);
                  const expulsionQuestion = targetName ? `¿Deseas expulsar a ${targetName} de la mutual?` : '¿Deseas expulsar al miembro de la mutual?';

                  return (
                    <View style={styles.votingActionContainer}>
                      <View style={styles.votingHeaderRow}>
                        <Text style={[styles.votingHeader, isExpulsion && { color: '#fca5a5' }]} numberOfLines={2}>
                          {isExpulsion ? expulsionQuestion : 'Emite tu voto (nominativo):'}
                        </Text>
                        {proposalDetail.my_vote ? (
                          <View style={[
                            styles.myVotePill,
                            {
                              backgroundColor: isExpulsion
                                ? (proposalDetail.my_vote === 'si'
                                    ? 'rgba(239, 68, 68, 0.25)'
                                    : proposalDetail.my_vote === 'no'
                                      ? 'rgba(16, 185, 129, 0.25)'
                                      : 'rgba(56, 189, 248, 0.25)')
                                : (proposalDetail.my_vote === 'si'
                                    ? 'rgba(16, 185, 129, 0.25)'
                                    : proposalDetail.my_vote === 'no'
                                      ? 'rgba(239, 68, 68, 0.25)'
                                      : 'rgba(56, 189, 248, 0.25)'),
                              borderColor: isExpulsion
                                ? (proposalDetail.my_vote === 'si'
                                    ? '#ef4444'
                                    : proposalDetail.my_vote === 'no'
                                      ? '#10b981'
                                      : '#38bdf8')
                                : (proposalDetail.my_vote === 'si'
                                    ? '#10b981'
                                    : proposalDetail.my_vote === 'no'
                                      ? '#ef4444'
                                      : '#38bdf8')
                            }
                          ]}>
                            <Text style={[
                              styles.myVotePillText,
                              {
                                color: isExpulsion
                                  ? (proposalDetail.my_vote === 'si'
                                      ? '#f87171'
                                      : proposalDetail.my_vote === 'no'
                                        ? '#34d399'
                                        : '#38bdf8')
                                  : (proposalDetail.my_vote === 'si'
                                      ? '#34d399'
                                      : proposalDetail.my_vote === 'no'
                                        ? '#f87171'
                                        : '#38bdf8')
                              }
                            ]}>
                              Tu voto: {isExpulsion
                                ? (proposalDetail.my_vote === 'si' ? '⚠️ Sí, expulsar' : proposalDetail.my_vote === 'no' ? '🛡️ No, mantener' : '⬜ Abstención')
                                : (proposalDetail.my_vote === 'si' ? '👍 SÍ' : proposalDetail.my_vote === 'no' ? '👎 NO' : '⬜ Abstención')}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      {/* Botones de Voto */}
                      <View style={styles.voteButtonsRow}>
                        <TouchableOpacity
                          style={[
                            styles.voteBtn,
                            isExpulsion ? styles.voteBtnNo : styles.voteBtnSi,
                            proposalDetail.my_vote
                              ? (proposalDetail.my_vote === 'si'
                                  ? (isExpulsion ? styles.voteBtnSelectedNo : styles.voteBtnSelectedSi)
                                  : styles.voteBtnDimmed)
                              : null
                          ]}
                          onPress={() => handleVotar('si')}
                          disabled={submittingVote}
                          activeOpacity={0.7}
                        >
                          <Text style={[
                            styles.voteBtnText,
                            proposalDetail.my_vote === 'si' && styles.voteBtnTextSelected,
                            proposalDetail.my_vote && proposalDetail.my_vote !== 'si' && styles.voteBtnTextDimmed
                          ]}>
                            {isExpulsion ? '⚠️ Sí, expulsar' : '👍 SÍ'}
                          </Text>
                          {proposalDetail.my_vote === 'si' ? (
                            <View style={[styles.voteBadge, isExpulsion ? styles.voteBadgeNo : styles.voteBadgeSi]}>
                              <Text style={isExpulsion ? styles.voteBadgeTextNo : styles.voteBadgeTextSi}>✓ Tu voto</Text>
                            </View>
                          ) : null}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.voteBtn,
                            isExpulsion ? styles.voteBtnSi : styles.voteBtnNo,
                            proposalDetail.my_vote
                              ? (proposalDetail.my_vote === 'no'
                                  ? (isExpulsion ? styles.voteBtnSelectedSi : styles.voteBtnSelectedNo)
                                  : styles.voteBtnDimmed)
                              : null
                          ]}
                          onPress={() => handleVotar('no')}
                          disabled={submittingVote}
                          activeOpacity={0.7}
                        >
                          <Text style={[
                            styles.voteBtnText,
                            proposalDetail.my_vote === 'no' && styles.voteBtnTextSelected,
                            proposalDetail.my_vote && proposalDetail.my_vote !== 'no' && styles.voteBtnTextDimmed
                          ]}>
                            {isExpulsion ? '🛡️ No, mantener' : `👎 NO ${proposalDetail.proposal_type === 'member_admission' ? '(Veto)' : ''}`}
                          </Text>
                          {proposalDetail.my_vote === 'no' ? (
                            <View style={[styles.voteBadge, isExpulsion ? styles.voteBadgeSi : styles.voteBadgeNo]}>
                              <Text style={isExpulsion ? styles.voteBadgeTextSi : styles.voteBadgeTextNo}>✓ Tu voto</Text>
                            </View>
                          ) : null}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.voteBtn,
                            styles.voteBtnAbstain,
                            proposalDetail.my_vote
                              ? (proposalDetail.my_vote === 'abstencion' ? styles.voteBtnSelectedAbstain : styles.voteBtnDimmed)
                              : null
                          ]}
                          onPress={() => handleVotar('abstencion')}
                          disabled={submittingVote}
                          activeOpacity={0.7}
                        >
                          <Text style={[
                            styles.voteBtnText,
                            proposalDetail.my_vote === 'abstencion' && styles.voteBtnTextSelected,
                            proposalDetail.my_vote && proposalDetail.my_vote !== 'abstencion' && styles.voteBtnTextDimmed
                          ]}>
                            ⬜ Abstención
                          </Text>
                          {proposalDetail.my_vote === 'abstencion' ? (
                            <View style={[styles.voteBadge, styles.voteBadgeAbstain]}>
                              <Text style={styles.voteBadgeTextAbstain}>✓ Tu voto</Text>
                            </View>
                          ) : null}
                        </TouchableOpacity>
                      </View>

                      {/* Indicadores de Votos */}
                      <View style={styles.voteStatsGrid}>
                        <View style={[
                          styles.voteStatBox,
                          { borderColor: isExpulsion ? '#ef4444' : '#10b981' },
                          proposalDetail.my_vote === 'si' && {
                            backgroundColor: isExpulsion ? 'rgba(239, 68, 68, 0.2)' : 'rgba(16, 185, 129, 0.2)',
                            borderWidth: 2
                          }
                        ]}>
                          <Text style={[styles.voteStatVal, { color: isExpulsion ? '#ef4444' : '#10b981' }]}>{proposalDetail.votes_yes || 0}</Text>
                          <Text style={[styles.voteStatLbl, proposalDetail.my_vote === 'si' && { color: isExpulsion ? '#f87171' : '#34d399', fontWeight: '800' }]}>
                            {isExpulsion ? 'EXPULSAR (SÍ)' : 'A FAVOR (SÍ)'}{proposalDetail.my_vote === 'si' ? '\n• Tú' : ''}
                          </Text>
                        </View>
                        <View style={[
                          styles.voteStatBox,
                          { borderColor: isExpulsion ? '#10b981' : '#ef4444' },
                          proposalDetail.my_vote === 'no' && {
                            backgroundColor: isExpulsion ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                            borderWidth: 2
                          }
                        ]}>
                          <Text style={[styles.voteStatVal, { color: isExpulsion ? '#10b981' : '#ef4444' }]}>{proposalDetail.votes_no || 0}</Text>
                          <Text style={[styles.voteStatLbl, proposalDetail.my_vote === 'no' && { color: isExpulsion ? '#34d399' : '#f87171', fontWeight: '800' }]}>
                            {isExpulsion ? 'MANTENER (NO)' : 'EN CONTRA (NO)'}{proposalDetail.my_vote === 'no' ? '\n• Tú' : ''}
                          </Text>
                        </View>
                        <View style={[
                          styles.voteStatBox,
                          { borderColor: proposalDetail.my_vote === 'abstencion' ? '#38bdf8' : '#94a3b8' },
                          proposalDetail.my_vote === 'abstencion' && { backgroundColor: 'rgba(56, 189, 248, 0.2)', borderWidth: 2 }
                        ]}>
                          <Text style={[styles.voteStatVal, { color: proposalDetail.my_vote === 'abstencion' ? '#38bdf8' : '#94a3b8' }]}>{proposalDetail.votes_abstain || 0}</Text>
                          <Text style={[styles.voteStatLbl, proposalDetail.my_vote === 'abstencion' && { color: '#38bdf8', fontWeight: '800' }]}>
                            ABSTENCIÓN{proposalDetail.my_vote === 'abstencion' ? '\n• Tú' : ''}
                          </Text>
                        </View>
                      </View>

                      {/* Avance del Censo y Participación */}
                      <View style={styles.voteProgressStrip}>
                        <Text style={styles.voteProgressText}>
                          👥 Participación: <Text style={{ fontWeight: 'bold', color: '#f8fafc' }}>
                            {(proposalDetail.total_votes_casted !== undefined ? proposalDetail.total_votes_casted : ((proposalDetail.votes_yes || 0) + (proposalDetail.votes_no || 0) + (proposalDetail.votes_abstain || 0)))} de {proposalDetail.total_active_members || 2} miembros
                          </Text>
                          {proposalDetail.pending_votes !== undefined && proposalDetail.pending_votes > 0
                            ? ` (Faltan ${proposalDetail.pending_votes} por votar)`
                            : (proposalDetail.total_votes_casted !== undefined && proposalDetail.total_votes_casted >= (proposalDetail.total_active_members || 2))
                              ? ' (100% del censo ha votado)'
                              : ''}
                        </Text>
                      </View>

                      {/* Botón para Concluir y Computar Votación si corresponde */}
                      {proposalDetail.can_conclude ? (
                        <View style={styles.concludeContainer}>
                          <TouchableOpacity
                            style={styles.concludeBtn}
                            onPress={handleCerrarPropuesta}
                            disabled={closingProposal}
                            activeOpacity={0.8}
                          >
                            {closingProposal ? (
                              <ActivityIndicator size="small" color="#fff" />
                            ) : (
                              <Text style={styles.concludeBtnText}>⚖️ Computar y Concluir Votación</Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      ) : null}

                      {/* Desplegable de Reglas y Detalles */}
                      <TouchableOpacity
                        style={styles.rulesToggleBtn}
                        onPress={() => setShowVotingRules(!showVotingRules)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.rulesToggleBtnText}>
                          ℹ️ {showVotingRules ? 'Ocultar regla y detalles' : 'Ver regla de votación y detalles'} {showVotingRules ? '▲' : '▼'}
                        </Text>
                      </TouchableOpacity>

                      {showVotingRules && (
                        <View style={styles.rulesCollapsibleContent}>
                          {proposalDetail.proposal_type === 'member_admission' && (
                            <Text style={styles.ruleNote}>
                              * Regla de Admisión: Requiere ≥75% de aprobación ({proposalDetail.votes_yes_needed || 2} de {proposalDetail.total_active_members || 2} votos SÍ) y cero votos NO (Consenso con Veto).
                            </Text>
                          )}
                          {proposalDetail.proposal_type === 'expulsion' && (
                            <Text style={styles.ruleNote}>
                              * Regla de Expulsión (Blindaje contra ausencias): Requiere quórum de participación obligatorio de al menos {proposalDetail.quorum_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75)} de {proposalDetail.total_active_members || 2} miembros habilitados (≥75% de participación) y supermayoría afirmativa de {proposalDetail.votes_yes_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75)} de {proposalDetail.total_active_members || 2} miembros habilitados (≥75% SÍ). Si la participación o los votos afirmativos no alcanzan el umbral, la expulsión es rechazada automáticamente para proteger al miembro ante inasistencias.
                            </Text>
                          )}
                          <Text style={[styles.concludeNote, proposalDetail.threshold_reached ? { color: '#4ade80' } : null]}>
                            {(() => {
                              if (proposalDetail.has_veto) {
                                return '🚫 Se ha registrado un voto en contra (Veto). Esta propuesta de admisión será rechazada.';
                              }
                              if (proposalDetail.proposal_type === 'member_admission') {
                                const needed = proposalDetail.votes_yes_needed || 2;
                                const currentYes = proposalDetail.votes_yes || 0;
                                const total = proposalDetail.total_active_members || 2;
                                const pending = proposalDetail.pending_votes !== undefined ? proposalDetail.pending_votes : (total - (currentYes + (proposalDetail.votes_no || 0) + (proposalDetail.votes_abstain || 0)));

                                if (proposalDetail.threshold_reached && pending === 0) {
                                  return '✓ Todos los miembros han votado y se alcanzó el umbral (≥75% SÍ sin vetos). Puedes registrar la resolución oficial ahora.';
                                }
                                if (currentYes >= total) {
                                  return '🎉 ¡Unanimidad afirmativa alcanzada (100% SÍ)! Puedes registrar la resolución oficial ahora.';
                                }
                                return `⏳ Votación en curso (${currentYes} de ${needed} votos SÍ requeridos). Faltan ${pending} miembro(s) por votar; si algún miembro vota NO se activará el veto.`;
                              }

                              if (proposalDetail.proposal_type === 'expulsion') {
                                const quorumReq = proposalDetail.quorum_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75);
                                const needed = proposalDetail.votes_yes_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75);
                                const currentYes = proposalDetail.votes_yes || 0;
                                const totalCasted = (proposalDetail.total_votes_casted !== undefined ? proposalDetail.total_votes_casted : ((proposalDetail.votes_yes || 0) + (proposalDetail.votes_no || 0) + (proposalDetail.votes_abstain || 0)));
                                const total = proposalDetail.total_active_members || 2;
                                const pending = proposalDetail.pending_votes !== undefined ? proposalDetail.pending_votes : Math.max(0, total - totalCasted);

                                if (proposalDetail.threshold_reached && pending === 0) {
                                  return '✓ Votación concluida: Se cumplió el quórum obligatorio y el umbral de aprobación (≥75% del censo habilitado). Puedes registrar la resolución oficial ahora.';
                                }
                                if (currentYes >= total) {
                                  return '🎉 ¡Unanimidad afirmativa alcanzada (100% de miembros habilitados)! Puedes registrar la resolución oficial ahora.';
                                }
                                return `⏳ Votación en curso (${currentYes} de ${needed} SÍ requeridos · Quórum: ${totalCasted} de ${quorumReq}). Faltan ${pending} miembro(s) por votar.`;
                              }

                              if (proposalDetail.threshold_reached && (proposalDetail.pending_votes === 0 || proposalDetail.time_remaining_seconds <= 0)) {
                                return '✓ El umbral de aprobación ha sido alcanzado. Puedes registrar la resolución oficial ahora.';
                              }
                              return '⏳ Votación en curso. Se espera la participación de todos los miembros o el vencimiento del plazo para registrar el resultado oficial.';
                            })()}
                          </Text>
                          {proposalDetail.proposal_type === 'member_admission' && (
                            <Text style={[styles.ruleNote, { marginTop: 6 }]}>
                              El enlace y código de invitación se generarán automáticamente en cuanto la asamblea apruebe el ingreso.
                            </Text>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })()}

                {/* ======================================================== */}
                {/* 2. INVITACIÓN OFICIAL (Solo si está Aprobada)           */}
                {/* ======================================================== */}
                {proposalDetail.proposal_type === 'member_admission' && proposalDetail.status === 'approved' && (
                  (proposalDetail.member_joined || proposalDetail.redeemed_by_name) ? (
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionHeader}>Estado del Ingreso:</Text>
                      <View style={[styles.infoBanner, { backgroundColor: 'rgba(16, 185, 129, 0.15)', borderColor: '#10b981' }]}>
                        <Text style={[styles.infoBannerText, { color: '#a7f3d0' }]}>
                          ✅ Ingreso Concretado: El familiar {proposalDetail.redeemed_by_name || proposalDetail.candidate_name} ya canjeó su invitación y es miembro activo de la mutual.
                        </Text>
                      </View>
                    </View>
                  ) : proposalDetail.admission_cancelled ? (
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionHeader}>Estado del Ingreso:</Text>
                      <View style={[styles.infoBanner, { backgroundColor: 'rgba(100, 116, 139, 0.2)', borderColor: '#64748b' }]}>
                        <Text style={[styles.infoBannerText, { color: '#cbd5e1' }]}>
                          ⏱️ Ingreso Cancelado: La invitación de 15 días expiró sin que el nuevo miembro ingresara a la mutual.
                        </Text>
                      </View>
                    </View>
                  ) : (proposalDetail.is_author || (currentUser?.id && proposalDetail.author_id === currentUser.id) || proposalDetail.invite_token) ? (
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionHeader}>Enlace de Invitación Oficial:</Text>
                      <View style={styles.detailInviteBox}>
                        <Text style={styles.detailInviteCode}>
                          {proposalDetail.invite_code_formatted || proposalDetail.invite_token}
                        </Text>
                        <Text style={styles.detailInviteSub}>
                          ⏳ Invitación aprobada de 15 días. Lista para compartir exclusivamente con el familiar.
                        </Text>
                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                          <TouchableOpacity
                            style={[styles.primaryButton, { flex: 1, backgroundColor: '#16a34a', marginVertical: 0 }]}
                            onPress={() =>
                              handleShareInvite(
                                proposalDetail.invite_token,
                                proposalDetail.candidate_name,
                                proposalDetail.invite_code_formatted
                              )
                            }
                          >
                            <Text style={styles.primaryButtonText}>💬 WhatsApp</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.secondaryButton, { flex: 1, marginVertical: 0 }]}
                            onPress={() => handleCopyCode(proposalDetail.invite_code_formatted || proposalDetail.invite_token)}
                          >
                            <Text style={styles.secondaryButtonText}>📋 Copiar</Text>
                          </TouchableOpacity>
                        </View>
                        <TouchableOpacity
                          style={styles.cancelInviteBtn}
                          onPress={handleCancelarIngreso}
                        >
                          <Text style={styles.cancelInviteBtnText}>⚠️ Cancelar Invitación de Ingreso</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionHeader}>Estado de la Invitación:</Text>
                      <View style={styles.infoBanner}>
                        <Text style={styles.infoBannerText}>
                          ⏳ Ingreso Aprobado • En Espera: La asamblea familiar aprobó el ingreso de {proposalDetail.candidate_name}. El código de invitación oficial fue asignado exclusivamente a {proposalDetail.author_name} (proponente) para su entrega al nuevo miembro.
                        </Text>
                      </View>
                    </View>
                  )
                )}

                {/* ======================================================== */}
                {/* 3. RESULTADO DE VOTACIÓN (Para propuestas concluidas)    */}
                {/* ======================================================== */}
                {(proposalDetail.status === 'approved' || proposalDetail.status === 'rejected') && (() => {
                  const typeLower = String(proposalDetail.proposal_type || '').toLowerCase();
                  const isExpulsion = typeLower === 'expulsion' || typeLower === 'member_expulsion' || String(proposalDetail.category || '').toUpperCase() === 'EXPULSION' || (proposalDetail.title && proposalDetail.title.toLowerCase().includes('expulsi'));

                  return (
                    <View style={styles.sectionCard}>
                      <Text style={styles.sectionHeader}>Resultado de la Votación</Text>
                      <View style={styles.voteStatsGrid}>
                        <View style={[styles.voteStatBox, { borderColor: isExpulsion ? '#ef4444' : '#10b981' }]}>
                          <Text style={[styles.voteStatVal, { color: isExpulsion ? '#ef4444' : '#10b981' }]}>{proposalDetail.votes_yes || 0}</Text>
                          <Text style={styles.voteStatLbl}>{isExpulsion ? 'EXPULSAR (SÍ)' : 'A FAVOR (SÍ)'}</Text>
                        </View>
                        <View style={[styles.voteStatBox, { borderColor: isExpulsion ? '#10b981' : '#ef4444' }]}>
                          <Text style={[styles.voteStatVal, { color: isExpulsion ? '#10b981' : '#ef4444' }]}>{proposalDetail.votes_no || 0}</Text>
                          <Text style={styles.voteStatLbl}>{isExpulsion ? 'MANTENER (NO)' : 'EN CONTRA (NO)'}</Text>
                        </View>
                        <View style={[styles.voteStatBox, { borderColor: '#94a3b8' }]}>
                          <Text style={[styles.voteStatVal, { color: '#94a3b8' }]}>{proposalDetail.votes_abstain || 0}</Text>
                          <Text style={styles.voteStatLbl}>ABSTENCIÓN</Text>
                        </View>
                      </View>

                      {/* Avance del Censo y Participación */}
                      <View style={styles.voteProgressStrip}>
                        <Text style={styles.voteProgressText}>
                          👥 Participación: <Text style={{ fontWeight: 'bold', color: '#f8fafc' }}>
                            {(proposalDetail.total_votes_casted !== undefined ? proposalDetail.total_votes_casted : ((proposalDetail.votes_yes || 0) + (proposalDetail.votes_no || 0) + (proposalDetail.votes_abstain || 0)))} de {proposalDetail.total_active_members || 2} miembros
                          </Text>
                        </Text>
                      </View>

                      {/* Desplegable de Reglas */}
                      <TouchableOpacity
                        style={styles.rulesToggleBtn}
                        onPress={() => setShowVotingRules(!showVotingRules)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.rulesToggleBtnText}>
                          ℹ️ {showVotingRules ? 'Ocultar regla de votación' : 'Ver regla de votación'} {showVotingRules ? '▲' : '▼'}
                        </Text>
                      </TouchableOpacity>

                      {showVotingRules && (
                        <View style={styles.rulesCollapsibleContent}>
                          {proposalDetail.proposal_type === 'member_admission' && (
                            <Text style={styles.ruleNote}>
                              * Regla de Admisión: Requiere ≥75% de aprobación ({proposalDetail.votes_yes_needed || 2} de {proposalDetail.total_active_members || 2} votos SÍ) y cero votos NO (Consenso con Veto).
                            </Text>
                          )}
                          {proposalDetail.proposal_type === 'expulsion' && (
                            <Text style={styles.ruleNote}>
                              * Regla de Expulsión (Blindaje contra ausencias): Requiere quórum de participación obligatorio de al menos {proposalDetail.quorum_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75)} de {proposalDetail.total_active_members || 2} miembros habilitados (≥75% de participación) y supermayoría afirmativa de {proposalDetail.votes_yes_needed || Math.ceil((proposalDetail.total_active_members || 2) * 0.75)} de {proposalDetail.total_active_members || 2} miembros habilitados (≥75% SÍ). Si la participación o los votos afirmativos no alcanzan el umbral, la expulsión es rechazada automáticamente para proteger al miembro ante inasistencias.
                            </Text>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })()}

                {/* ======================================================== */}
                {/* 4. SECCIÓN DE DEFENSA (Si es Expulsión)                 */}
                {/* ======================================================== */}
                {proposalDetail.proposal_type === 'expulsion' && (
                  <View style={styles.sectionCard}>
                    <Text style={styles.sectionHeader}>Defensa del Miembro Acusado:</Text>
                    {proposalDetail.defense_text ? (
                      <View style={styles.defenseQuoteBox}>
                        <Text style={styles.defenseQuoteText}>"{proposalDetail.defense_text}"</Text>
                      </View>
                    ) : (
                      <Text style={styles.noDefenseText}>
                        El miembro aún no ha publicado su texto de defensa.
                      </Text>
                    )}

                    {/* Formulario de defensa si el usuario actual es el acusado */}
                    {currentUser?.id === proposalDetail.target_member_id && proposalDetail.status === 'debate' && (
                      <View style={{ marginTop: 12 }}>
                        <Text style={styles.inputLabel}>Tu texto de defensa:</Text>
                        <TextInput
                          style={styles.textArea}
                          placeholder="Escribe tus argumentos o explicaciones para la asamblea..."
                          placeholderTextColor="#64748b"
                          multiline
                          numberOfLines={4}
                          value={defenseInput}
                          onChangeText={setDefenseInput}
                        />
                        <TouchableOpacity
                          style={styles.primaryButton}
                          onPress={handlePublicarDefensa}
                          disabled={submittingDefense}
                        >
                          {submittingDefense ? (
                            <ActivityIndicator color="#fff" />
                          ) : (
                            <Text style={styles.primaryButtonText}>
                              {proposalDetail.defense_text ? 'Actualizar Mi Defensa' : 'Publicar Mi Defensa'}
                            </Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                )}

                {/* FORO DE DEBATE Y DELIBERACIÓN */}
                <View style={styles.sectionCard}>
                  <View style={styles.forumHeaderRow}>
                    <Text style={styles.sectionHeader}>💬 Foro de Debate ({comments.length})</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {loadingComments ? (
                        <ActivityIndicator size="small" color="#38bdf8" />
                      ) : (
                        <TouchableOpacity
                          onPress={() => fetchComments(proposalDetail.id)}
                          style={styles.refreshForumBtn}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.refreshForumBtnText}>🔄 Actualizar</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  {proposalDetail.status === 'debate' && (
                    <View style={styles.debateNoticeBox}>
                      <Text style={styles.debateNoticeTitle}>💬 Período de Deliberación Activo</Text>
                      <Text style={styles.debateNoticeSub}>
                        Expresa tus argumentos, dudas o preguntas antes de la votación formal.
                      </Text>
                    </View>
                  )}

                  {comments.length === 0 ? (
                    <View style={styles.emptyCommentsBox}>
                      <Text style={styles.emptyCommentsText}>
                        Aún no hay comentarios en este debate. ¡Sé el primero en compartir tu opinión con la familia!
                      </Text>
                    </View>
                  ) : (
                    comments.map((c) => {
                      let stanceColor = '#38bdf8';
                      let stanceBg = '#075985';
                      let stanceText = '💬 Opinión';
                      if (c.stance === 'favor') {
                        stanceColor = '#34d399';
                        stanceBg = '#065f46';
                        stanceText = '👍 A favor';
                      } else if (c.stance === 'contra') {
                        stanceColor = '#f87171';
                        stanceBg = '#881337';
                        stanceText = '👎 En contra';
                      } else if (c.stance === 'duda') {
                        stanceColor = '#facc15';
                        stanceBg = '#854d0e';
                        stanceText = '🤔 Con dudas';
                      }

                      return (
                        <View key={c.id} style={[styles.commentCard, c.is_mine && styles.myCommentCard]}>
                          <View style={styles.commentHeader}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, flexWrap: 'wrap', gap: 4 }}>
                              <Text style={styles.commentAuthor}>👤 {c.author_name}</Text>
                              {c.is_mine && <Text style={styles.myCommentBadge}> (Tú)</Text>}
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <TouchableOpacity
                                style={styles.replyCommentBtn}
                                onPress={() => handleReplyToAuthor(c.author_name)}
                                activeOpacity={0.7}
                              >
                                <Text style={styles.replyCommentBtnText}>@ Responder</Text>
                              </TouchableOpacity>
                              {c.stance ? (
                                <View style={[styles.stanceBadge, { backgroundColor: stanceBg }]}>
                                  <Text style={[styles.stanceBadgeText, { color: stanceColor }]}>{stanceText}</Text>
                                </View>
                              ) : null}
                            </View>
                          </View>
                          {renderCommentContent(c.content)}
                          {c.attachment_url && c.attachment_type === 'image' && (
                            <TouchableOpacity
                              activeOpacity={0.85}
                              onPress={() => openImageViewer(
                                c.attachment_url,
                                `Adjunto - ${c.author_name}`,
                                { author: c.author_name, date: c.created_at }
                              )}
                              style={styles.commentImageTouchable}
                            >
                              <Image
                                source={{ uri: getFullUrl(c.attachment_url) }}
                                style={styles.commentImageAttachment}
                                resizeMode="cover"
                              />
                              <View style={styles.imageTapHint}>
                                <Text style={styles.imageTapHintText}>🔍 Toca para ampliar imagen</Text>
                              </View>
                            </TouchableOpacity>
                          )}
                          <Text style={styles.commentDate}>
                            {c.created_at ? new Date(c.created_at).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }) : ''}
                          </Text>
                        </View>
                      );
                    })
                  )}

                  {/* Formulario para publicar en el foro */}
                  {(proposalDetail.status === 'debate' || proposalDetail.status === 'voting') && (
                    <View style={styles.addCommentBox}>
                      <Text style={styles.addCommentLabel}>Tu postura o intervención:</Text>
                      <View style={styles.stancePillsRow}>
                        {[
                          { key: 'favor', label: '👍 A favor' },
                          { key: 'contra', label: '👎 En contra' },
                          { key: 'duda', label: '🤔 Con dudas' },
                          { key: 'opinión', label: '💬 Opinión' },
                        ].map((s) => (
                          <TouchableOpacity
                            key={s.key}
                            style={[
                              styles.stancePill,
                              commentStance === s.key && styles.stancePillSelected
                            ]}
                            onPress={() => setCommentStance(s.key)}
                          >
                            <Text
                              style={[
                                styles.stancePillText,
                                commentStance === s.key && styles.stancePillTextSelected
                              ]}
                            >
                              {s.label}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>

                      {replyingTo && (
                        <View style={styles.replyingBanner}>
                          <Text style={styles.replyingText}>
                            ↩️ Respondiendo a <Text style={styles.replyingAuthor}>@{replyingTo}</Text>
                          </Text>
                          <TouchableOpacity
                            onPress={() => {
                              setReplyingTo(null);
                              setCommentText((prev) => prev.replace(`@${replyingTo} `, '').replace(`@${replyingTo}`, ''));
                            }}
                            style={styles.cancelReplyBtn}
                          >
                            <Text style={styles.cancelReplyText}>✕ Cancelar</Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      <TextInput
                        ref={commentInputRef}
                        style={styles.commentTextInput}
                        placeholder={replyingTo ? `Responde a @${replyingTo}...` : "Escribe tu argumento o pregunta para la asamblea..."}
                        placeholderTextColor="#64748b"
                        multiline
                        value={commentText}
                        onChangeText={(txt) => {
                          setCommentText(txt);
                          if (replyingTo && !txt.includes(`@${replyingTo}`)) {
                            setReplyingTo(null);
                          }
                        }}
                      />

                      {commentAttachment && (
                        <View style={styles.attachmentPreviewRow}>
                          <Image source={{ uri: commentAttachment.uri }} style={styles.attachmentThumb} />
                          <View style={{ flex: 1, marginLeft: 8 }}>
                            <Text style={styles.attachmentLabel}>Foto lista para el foro</Text>
                            <TouchableOpacity onPress={handlePickCommentImage} style={{ marginTop: 2 }}>
                              <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: '600' }}>✏️ Cambiar / Recortar otra</Text>
                            </TouchableOpacity>
                          </View>
                          <TouchableOpacity onPress={() => setCommentAttachment(null)}>
                            <Text style={styles.removeAttachmentText}>✕ Quitar</Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      <View style={styles.commentActionsRow}>
                        <TouchableOpacity
                          style={styles.attachButton}
                          onPress={handlePickCommentImage}
                        >
                          <Text style={styles.attachButtonText}>📷 Adjuntar Foto</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.sendCommentButton, (!commentText.trim() && !commentAttachment) && styles.sendCommentButtonDisabled]}
                          onPress={handleSendComment}
                          disabled={submittingComment || (!commentText.trim() && !commentAttachment)}
                        >
                          {submittingComment ? (
                            <ActivityIndicator size="small" color="#fff" />
                          ) : (
                            <Text style={styles.sendCommentButtonText}>Publicar en Foro</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>

                {/* Desglose Nominativo de Votos (Solo visible una vez iniciada la fase de votación) */}
                {proposalDetail.status !== 'debate' && (
                  <View style={styles.sectionCard}>
                    <Text style={styles.sectionHeader}>Registro de Votantes (Nominativo)</Text>
                    {!proposalDetail.votes_list || proposalDetail.votes_list.length === 0 ? (
                      <Text style={styles.emptyVotersText}>Aún no se han emitido votos en esta asamblea.</Text>
                    ) : (
                      proposalDetail.votes_list.map((v, idx) => (
                        <View key={idx} style={styles.voterRow}>
                          <Text style={styles.voterName}>👤 {v.voter_name}</Text>
                          <View style={[styles.voterPill, { backgroundColor: v.choice === 'si' ? '#065f46' : v.choice === 'no' ? '#881337' : '#334155' }]}>
                            <Text style={styles.voterPillText}>{v.choice.toUpperCase()}</Text>
                          </View>
                        </View>
                      ))
                    )}
                  </View>
                )}

                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={() => setShowDetailModal(false)}
                >
                  <Text style={styles.secondaryButtonText}>Volver a la Lista</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ======================================================== */}
      {/* MODAL PROPONER INGRESO                                   */}
      {/* ======================================================== */}
      <Modal visible={showIngresoModal} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            {createdInvite ? (
              <View style={styles.successModalContainer}>
                {createdInvite.status === 'approved' ? (
                  <>
                    <View style={styles.successBadgeCircle}>
                      <Text style={{ fontSize: 34 }}>🎉</Text>
                    </View>
                    <Text style={styles.successModalTitle}>¡Ingreso Aprobado Inmediatamente!</Text>
                    <Text style={styles.successModalSubtext}>
                      Al ser el único miembro activo de la mutual, el ingreso de{' '}
                      <Text style={{ fontWeight: 'bold', color: '#f8fafc' }}>{createdInvite.candidate_name}</Text>{' '}
                      no requiere votación en asamblea. Ya puedes compartir la invitación.
                    </Text>

                    <View style={styles.inviteShareBox}>
                      <Text style={styles.inviteShareBoxLabel}>CÓDIGO DE INVITACIÓN OFICIAL (15 DÍAS)</Text>
                      <Text style={styles.inviteShareBoxCode}>{createdInvite.invite_code_formatted}</Text>
                      <View style={styles.inviteBadgeRow}>
                        <Text style={styles.inviteValidityBadge}>⏱️ Válido por 15 días</Text>
                        <Text style={styles.inviteGovBadge}>✅ Aprobado</Text>
                      </View>
                    </View>

                    <TouchableOpacity
                      style={styles.whatsappShareButton}
                      onPress={() =>
                        handleShareInvite(
                          createdInvite.invite_token,
                          createdInvite.candidate_name,
                          createdInvite.invite_code_formatted
                        )
                      }
                    >
                      <Text style={styles.whatsappShareButtonText}>💬 Enviar por WhatsApp / Mensajería</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.copyCodeButton}
                      onPress={() => handleCopyCode(createdInvite.invite_code_formatted || createdInvite.invite_token)}
                    >
                      <Text style={styles.copyCodeButtonText}>📋 Copiar Código</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <View style={[styles.successBadgeCircle, { backgroundColor: 'rgba(2, 132, 199, 0.2)' }]}>
                      <Text style={{ fontSize: 34 }}>💬</Text>
                    </View>
                    <Text style={styles.successModalTitle}>¡Propuesta en Período de Debate!</Text>
                    <Text style={styles.successModalSubtext}>
                      Se ha iniciado el período de {theme.isQA ? '1 día' : '4 días'} de debate en la asamblea familiar para{' '}
                      <Text style={{ fontWeight: 'bold', color: '#f8fafc' }}>{createdInvite.candidate_name}</Text>.
                    </Text>

                    <View style={styles.pendingAssemblyBoxModal}>
                      <Text style={styles.pendingAssemblyBoxTitle}>⚖️ Sujeto a Votación de la Asamblea</Text>
                      <Text style={styles.pendingAssemblyBoxText}>
                        El enlace y código de invitación se generarán automáticamente en cuanto la asamblea apruebe el ingreso. Los miembros ya pueden deliberar en el foro de debate.
                      </Text>
                    </View>
                  </>
                )}

                <TouchableOpacity
                  style={styles.finishButton}
                  onPress={() => {
                    setShowIngresoModal(false);
                    setCreatedInvite(null);
                    setCandidateName('');
                    setCandidateRelation('');
                    setCandidatePhone('');
                    setJustificacionIngreso('');
                  }}
                >
                  <Text style={styles.finishButtonText}>Ver Propuesta en la Asamblea</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <ScrollView
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ flexGrow: 1, paddingBottom: keyboardVisible ? 35 : 15 }}
              >
                <View style={styles.modalHeaderRow}>
                  <Text style={styles.modalTitle}>📥 Proponer Ingreso Familiar</Text>
                  <TouchableOpacity onPress={() => setShowIngresoModal(false)}>
                    <Text style={styles.closeButtonText}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.instructionText}>
                  Invita a un familiar a unirse a la mutual. No requiere cuenta previa; se generará un enlace válido por 15 días.
                </Text>

                {/* Nombre del candidato */}
                <Text style={styles.inputLabel}>Nombre Completo del Familiar *</Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="Ej: Carlos Andrés Pérez"
                  placeholderTextColor="#64748b"
                  value={candidateName}
                  onChangeText={setCandidateName}
                />

                {/* Parentesco */}
                <Text style={styles.inputLabel}>Parentesco o Vínculo Familiar</Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="Ej: Hermano, Hija, Tío, Primo..."
                  placeholderTextColor="#64748b"
                  value={candidateRelation}
                  onChangeText={setCandidateRelation}
                />

                {/* Teléfono opcional */}
                <Text style={styles.inputLabel}>Teléfono / WhatsApp (Opcional)</Text>
                <TextInput
                  style={styles.formInput}
                  placeholder="Ej: +58 412 1234567"
                  placeholderTextColor="#64748b"
                  keyboardType="phone-pad"
                  value={candidatePhone}
                  onChangeText={setCandidatePhone}
                />

                {/* Justificación */}
                <Text style={styles.inputLabel}>Justificación para la mutual *</Text>
                <TextInput
                  style={styles.textArea}
                  placeholder="Explica a la familia por qué este candidato debe unirse a la mutual..."
                  placeholderTextColor="#64748b"
                  multiline
                  numberOfLines={3}
                  value={justificacionIngreso}
                  onChangeText={setJustificacionIngreso}
                />

                <View style={styles.infoBanner}>
                  <Text style={styles.infoBannerText}>
                    {theme.isQA
                      ? 'ℹ️ Proceso (QA): 1 día de debate + 1 día de votación. Se aprueba con supermayoría del 75% y consenso con veto. Tu familiar tendrá 15 días para canjear el enlace.'
                      : 'ℹ️ Proceso: 4 días de debate + 3 días de votación. Se aprueba con supermayoría del 75% y consenso con veto. Tu familiar tendrá 15 días para canjear el enlace.'}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={handleProponerIngreso}
                  disabled={submittingIngreso}
                >
                  {submittingIngreso ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.primaryButtonText}>Crear Propuesta</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={() => setShowIngresoModal(false)}
                >
                  <Text style={styles.secondaryButtonText}>Cancelar</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ======================================================== */}
      {/* MODAL PROPONER EXPULSIÓN                                 */}
      {/* ======================================================== */}
      <Modal visible={showExpulsionModal} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, keyboardVisible && styles.modalOverlayShifted]}
        >
          <View style={[styles.modalContent, { maxHeight: keyboardVisible ? (Platform.OS === 'android' ? '70%' : '80%') : '90%' }]}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled={true}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ flexGrow: 1, paddingBottom: keyboardVisible ? 35 : 15 }}
            >
              <View style={styles.modalHeaderRow}>
                <Text style={[styles.modalTitle, { color: '#f43f5e' }]}>⚠️ Proponer Expulsión</Text>
                <TouchableOpacity onPress={() => setShowExpulsionModal(false)}>
                  <Text style={styles.closeButtonText}>✕</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.instructionText}>
                Selecciona al miembro activo que deseas someter al proceso de expulsión:
              </Text>

              {/* Lista de expulsables */}
              <View style={styles.candidatosList}>
                {expulsables.length === 0 ? (
                  <Text style={styles.emptyListText}>No hay miembros disponibles para proponer expulsión.</Text>
                ) : (
                  expulsables.map((m) => (
                    <TouchableOpacity
                      key={m.id}
                      style={[
                        styles.candidatoItem,
                        selectedExpulsableId === m.id && styles.candidatoItemSelected
                      ]}
                      onPress={() => setSelectedExpulsableId(m.id)}
                    >
                      <View>
                        <Text style={styles.candidatoName}>{m.first_name} {m.last_name}</Text>
                        <Text style={styles.candidatoEmail}>{m.email}</Text>
                      </View>
                      <View style={[styles.radioCircle, selectedExpulsableId === m.id && styles.radioCircleSelected]} />
                    </TouchableOpacity>
                  ))
                )}
              </View>

              {/* Motivo */}
              <Text style={styles.inputLabel}>Motivo fundamentado de expulsión:</Text>
              <TextInput
                style={styles.textArea}
                placeholder="Detalla los motivos objetivos (incumplimiento reiterado, falta a los acuerdos, etc.)..."
                placeholderTextColor="#64748b"
                multiline
                numberOfLines={4}
                value={motivoExpulsion}
                onChangeText={setMotivoExpulsion}
              />

              <View style={[styles.infoBanner, { backgroundColor: 'rgba(239, 68, 68, 0.15)', borderColor: '#ef4444' }]}>
                <Text style={[styles.infoBannerText, { color: '#fca5a5' }]}>
                  {theme.isQA
                    ? '⚠️ Garantía de defensa (QA): Inicia con 1 día de debate donde el acusado presentará sus descargos, seguidos de 1 día de votación (75% requerido).'
                    : '⚠️ Garantía de defensa: Inicia con 10 días de debate donde el acusado presentará sus descargos, seguidos de 4 días de votación (75% requerido).'}
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.primaryButton, { backgroundColor: '#e11d48' }]}
                onPress={handleProponerExpulsion}
                disabled={submittingExpulsion}
              >
                {submittingExpulsion ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryButtonText}>Someter Expulsión a Asamblea</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={() => setShowExpulsionModal(false)}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Visor de Imágenes / Adjuntos */}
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
                  {selectedReceipt?.title || 'Adjunto de la Asamblea'}
                </Text>
                {selectedReceipt?.author && (
                  <Text style={styles.receiptModalSubtitle}>
                    Publicado por: <Text style={{ color: '#38bdf8', fontWeight: 'bold' }}>{selectedReceipt.author}</Text>
                  </Text>
                )}
                {selectedReceipt?.date && (
                  <Text style={styles.receiptModalRef}>
                    {new Date(selectedReceipt.date).toLocaleString('es-VE', { dateStyle: 'medium', timeStyle: 'short' })}
                  </Text>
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
                  <Text style={{ color: '#94a3b8', marginTop: 10, fontSize: 13 }}>Cargando imagen...</Text>
                </View>
              )}
              {imageError ? (
                <View style={styles.receiptErrorContainer}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>⚠️</Text>
                  <Text style={{ color: '#f8fafc', fontWeight: 'bold', fontSize: 14 }}>No se pudo cargar la imagen previa</Text>
                  <Text style={{ color: '#94a3b8', fontSize: 12, textAlign: 'center', marginTop: 4, paddingHorizontal: 20 }}>
                    Puedes abrir el adjunto directamente en tu navegador o visor externo.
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
    </View>
  );
}

// ==========================================
// ESTILOS
// ==========================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
    paddingHorizontal: 16
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#0f172a'
  },
  emptyText: {
    color: '#94a3b8',
    fontSize: 16,
    textAlign: 'center'
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10
  },
  proposeAdmissionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0284c7',
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6
  },
  admissionButtonText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13.5
  },
  proposeExpulsionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#ef4444',
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6
  },
  expulsionButtonText: {
    color: '#f87171',
    fontWeight: '700',
    fontSize: 13.5
  },
  buttonIcon: {
    fontSize: 15
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    borderRadius: 10,
    padding: 3,
    marginBottom: 10
  },
  tabButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8
  },
  tabButtonActive: {
    backgroundColor: '#334155'
  },
  tabButtonText: {
    color: '#94a3b8',
    fontSize: 14,
    fontWeight: '600'
  },
  tabButtonTextActive: {
    color: '#ffffff',
    fontWeight: '700'
  },
  proposalCard: {
    backgroundColor: '#1e293b',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)'
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10
  },
  typeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8
  },
  typeBadgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700'
  },
  statusPill: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700'
  },
  cardTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 8
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12
  },
  metaText: {
    color: '#94a3b8',
    fontSize: 13,
    flex: 1,
    marginRight: 8,
  },
  metaHighlight: {
    color: '#e2e8f0',
    fontWeight: '600'
  },
  timerText: {
    color: '#fbbf24',
    fontSize: 12,
    fontWeight: '600'
  },
  voteSummaryContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    flexWrap: 'wrap',
    gap: 6
  },
  voteCounter: {
    flexDirection: 'row',
    gap: 12
  },
  voteCounterText: {
    color: '#cbd5e1',
    fontSize: 13
  },
  myVoteBadge: {
    backgroundColor: '#334155',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6
  },
  myVoteText: {
    color: '#e2e8f0',
    fontSize: 11
  },
  vetoBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderRadius: 8,
    padding: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#ef4444'
  },
  vetoBannerText: {
    color: '#fca5a5',
    fontSize: 12,
    fontWeight: '600'
  },
  cardFooter: {
    marginTop: 10,
    width: '100%'
  },
  primaryVoteActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1.5,
    gap: 8
  },
  primaryVoteActionBtnPending: {
    backgroundColor: '#0284c7',
    borderColor: '#38bdf8',
    shadowColor: '#0284c7',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 5,
    elevation: 4
  },
  primaryVoteActionBtnVoted: {
    backgroundColor: '#0369a1',
    borderColor: '#38bdf8',
    shadowColor: '#0369a1',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3
  },
  primaryVoteActionBtnDebate: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderColor: '#f59e0b'
  },
  primaryVoteActionBtnWaitingAuthor: {
    backgroundColor: '#0284c7',
    borderColor: '#38bdf8',
    shadowColor: '#0284c7',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 5,
    elevation: 4
  },
  primaryVoteActionBtnWaitingOther: {
    backgroundColor: 'rgba(2, 132, 199, 0.25)',
    borderColor: '#0284c7'
  },
  primaryVoteActionBtnClosed: {
    backgroundColor: 'rgba(51, 65, 85, 0.5)',
    borderColor: 'rgba(148, 163, 184, 0.25)'
  },
  voteActionBtnIcon: {
    fontSize: 16
  },
  primaryVoteActionText: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.2
  },
  primaryVoteActionTextPending: {
    color: '#ffffff'
  },
  primaryVoteActionTextVoted: {
    color: '#ffffff'
  },
  primaryVoteActionTextDebate: {
    color: '#fbbf24'
  },
  primaryVoteActionTextWaitingAuthor: {
    color: '#ffffff'
  },
  primaryVoteActionTextWaitingOther: {
    color: '#38bdf8'
  },
  primaryVoteActionTextClosed: {
    color: '#cbd5e1'
  },
  cancelledAdmissionText: {
    color: '#94a3b8',
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 4
  },
  cancelInviteBtn: {
    marginTop: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.5)',
    backgroundColor: 'rgba(239, 68, 68, 0.1)'
  },
  cancelInviteBtnText: {
    color: '#f87171',
    fontSize: 13,
    fontWeight: '600'
  },
  viewDetailText: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: '700'
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12
  },
  emptyTitle: {
    color: '#f1f5f9',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6
  },
  emptySubtext: {
    color: '#64748b',
    fontSize: 13,
    textAlign: 'center'
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end'
  },
  modalOverlayShifted: {
    justifyContent: 'flex-start',
    paddingTop: Platform.OS === 'android' ? 35 : 55,
  },
  modalContent: {
    backgroundColor: '#1e293b',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '90%'
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14
  },
  modalTitle: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 12
  },
  closeButtonText: {
    color: '#94a3b8',
    fontSize: 20,
    padding: 4
  },
  phaseAlert: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#3b82f6'
  },
  phaseAlertTitle: {
    color: '#60a5fa',
    fontWeight: '700',
    fontSize: 15
  },
  phaseAlertSub: {
    color: '#93c5fd',
    fontSize: 13,
    marginTop: 2
  },
  sectionCard: {
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14
  },
  sectionHeader: {
    color: '#cbd5e1',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6
  },
  sectionBody: {
    color: '#f1f5f9',
    fontSize: 14,
    lineHeight: 20
  },
  proposerNote: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 8,
    fontStyle: 'italic'
  },
  defenseQuoteBox: {
    backgroundColor: '#1e293b',
    borderRadius: 8,
    padding: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#38bdf8',
    marginTop: 6
  },
  defenseQuoteText: {
    color: '#e2e8f0',
    fontSize: 14,
    fontStyle: 'italic'
  },
  noDefenseText: {
    color: '#64748b',
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 4
  },
  voteStatsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 10
  },
  voteStatBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 68
  },
  voteStatVal: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center'
  },
  voteStatLbl: {
    color: '#94a3b8',
    fontSize: 9.5,
    fontWeight: '700',
    marginTop: 2,
    textAlign: 'center',
    lineHeight: 13
  },
  ruleNote: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 6
  },
  voteProgressStrip: {
    backgroundColor: 'rgba(30, 41, 59, 0.7)',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: 'rgba(71, 85, 105, 0.4)',
  },
  voteProgressText: {
    color: '#cbd5e1',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  votingActionContainer: {
    backgroundColor: '#0f172a',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#3b82f6'
  },
  votingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  votingHeader: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  myVotePill: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
    flexShrink: 0,
  },
  myVotePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  rulesToggleBtn: {
    marginTop: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  rulesToggleBtnText: {
    color: '#60a5fa',
    fontSize: 12,
    fontWeight: '600',
  },
  rulesCollapsibleContent: {
    marginTop: 8,
    padding: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  assemblyRulesToggleBtn: {
    backgroundColor: 'rgba(30, 41, 59, 0.6)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  assemblyRulesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  assemblyRulesToggleText: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '700',
  },
  assemblyRulesCard: {
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  ruleItem: {
    marginBottom: 2,
  },
  ruleItemTitle: {
    color: '#38bdf8',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  ruleItemDesc: {
    color: '#cbd5e1',
    fontSize: 11,
    lineHeight: 16,
  },
  voteButtonsRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'stretch',
    marginBottom: 12,
  },
  voteBtn: {
    flex: 1,
    minHeight: 58,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  voteBtnSi: {
    backgroundColor: '#064e3b',
    borderColor: '#059669',
  },
  voteBtnNo: {
    backgroundColor: '#7f1d1d',
    borderColor: '#dc2626',
  },
  voteBtnAbstain: {
    backgroundColor: '#1e293b',
    borderColor: '#64748b',
  },
  voteBtnSelectedSi: {
    backgroundColor: '#059669',
    borderColor: '#34d399',
    borderWidth: 2.5,
    shadowColor: '#34d399',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.5,
    shadowRadius: 5,
    elevation: 5,
  },
  voteBtnSelectedNo: {
    backgroundColor: '#b91c1c',
    borderColor: '#f87171',
    borderWidth: 2.5,
    shadowColor: '#f87171',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.5,
    shadowRadius: 5,
    elevation: 5,
  },
  voteBtnSelectedAbstain: {
    backgroundColor: '#334155',
    borderColor: '#38bdf8',
    borderWidth: 2.5,
    shadowColor: '#38bdf8',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.5,
    shadowRadius: 5,
    elevation: 5,
  },
  voteBtnDimmed: {
    opacity: 0.35,
    backgroundColor: '#0b1329',
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  voteBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  voteBtnTextSelected: {
    fontWeight: '800',
    color: '#ffffff',
  },
  voteBtnTextDimmed: {
    color: '#94a3b8',
  },
  voteBadge: {
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  voteBadgeSi: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    borderWidth: 1,
    borderColor: '#ffffff',
  },
  voteBadgeNo: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    borderWidth: 1,
    borderColor: '#ffffff',
  },
  voteBadgeAbstain: {
    backgroundColor: 'rgba(56, 189, 248, 0.25)',
    borderWidth: 1,
    borderColor: '#38bdf8',
  },
  voteBadgeTextSi: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  voteBadgeTextNo: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  voteBadgeTextAbstain: {
    color: '#38bdf8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  debateNoticeBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#f59e0b'
  },
  debateNoticeTitle: {
    color: '#fbbf24',
    fontSize: 14,
    fontWeight: '700'
  },
  debateNoticeSub: {
    color: '#fef3c7',
    fontSize: 12,
    marginTop: 4,
    lineHeight: 18
  },
  emptyVotersText: {
    color: '#64748b',
    fontSize: 13,
    fontStyle: 'italic',
    marginTop: 4
  },
  voterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b'
  },
  voterName: {
    color: '#e2e8f0',
    fontSize: 13
  },
  voterPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6
  },
  voterPillText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700'
  },
  closeProposalButton: {
    backgroundColor: '#475569',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 10
  },
  closeProposalButtonText: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700'
  },
  primaryButton: {
    backgroundColor: '#0284c7',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 8
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700'
  },
  secondaryButton: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 16
  },
  secondaryButtonText: {
    color: '#94a3b8',
    fontSize: 14
  },
  instructionText: {
    color: '#94a3b8',
    fontSize: 13,
    marginBottom: 12
  },
  searchInput: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 14,
    marginBottom: 12
  },
  candidatosList: {
    maxHeight: 180,
    marginBottom: 14
  },
  emptyListText: {
    color: '#64748b',
    fontSize: 13,
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 16
  },
  candidatoItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#334155'
  },
  candidatoItemSelected: {
    borderColor: '#0284c7',
    backgroundColor: 'rgba(2, 132, 199, 0.15)'
  },
  candidatoName: {
    color: '#f8fafc',
    fontSize: 14,
    fontWeight: '600'
  },
  candidatoEmail: {
    color: '#64748b',
    fontSize: 12
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#64748b'
  },
  radioCircleSelected: {
    borderColor: '#0284c7',
    backgroundColor: '#0284c7'
  },
  formInput: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 14,
    marginBottom: 12
  },
  admissionSnippetContainer: {
    backgroundColor: 'rgba(2, 132, 199, 0.08)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(2, 132, 199, 0.25)',
    padding: 10,
    marginTop: 8,
    marginBottom: 8
  },
  admissionRelationText: {
    color: '#94a3b8',
    fontSize: 13,
    marginBottom: 6
  },
  inviteSnippetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6
  },
  inviteSnippetCodePill: {
    backgroundColor: '#0f172a',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#38bdf8'
  },
  inviteSnippetCodeText: {
    color: '#38bdf8',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 1
  },
  shareSnippetBtn: {
    backgroundColor: '#16a34a',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8
  },
  shareSnippetBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 12
  },
  redeemedText: {
    color: '#94a3b8',
    fontSize: 12,
    marginTop: 2
  },
  pendingClaimText: {
    color: '#f59e0b',
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 2
  },
  pendingAssemblyText: {
    color: '#38bdf8',
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 3
  },
  detailInviteBox: {
    backgroundColor: '#0f172a',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#0284c7',
    alignItems: 'center'
  },
  detailInviteCode: {
    color: '#38bdf8',
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 4
  },
  detailInviteSub: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center'
  },
  successModalContainer: {
    alignItems: 'center',
    paddingVertical: 16
  },
  successBadgeCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12
  },
  successModalTitle: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8
  },
  successModalSubtext: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 16,
    paddingHorizontal: 10
  },
  inviteShareBox: {
    width: '100%',
    backgroundColor: '#0f172a',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#0284c7',
    padding: 16,
    alignItems: 'center',
    marginBottom: 16
  },
  inviteShareBoxLabel: {
    color: '#7dd3fc',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 6
  },
  inviteShareBoxCode: {
    color: '#38bdf8',
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 8
  },
  inviteBadgeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4
  },
  inviteValidityBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    color: '#fbbf24',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden'
  },
  inviteGovBadge: {
    backgroundColor: 'rgba(2, 132, 199, 0.15)',
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    overflow: 'hidden'
  },
  whatsappShareButton: {
    width: '100%',
    backgroundColor: '#16a34a',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 10
  },
  whatsappShareButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700'
  },
  copyCodeButton: {
    width: '100%',
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 12
  },
  copyCodeButtonText: {
    color: '#94a3b8',
    fontSize: 14,
    fontWeight: '600'
  },
  finishButton: {
    width: '100%',
    backgroundColor: '#0284c7',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 8
  },
  finishButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700'
  },
  inputLabel: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6
  },
  textArea: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    padding: 12,
    color: '#ffffff',
    fontSize: 14,
    textAlignVertical: 'top',
    minHeight: 80,
    marginBottom: 12
  },
  infoBanner: {
    backgroundColor: 'rgba(2, 132, 199, 0.15)',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#0284c7',
    marginBottom: 12
  },
  infoBannerText: {
    color: '#7dd3fc',
    fontSize: 12,
    lineHeight: 16
  },
  pendingAssemblyBoxModal: {
    width: '100%',
    backgroundColor: '#0f172a',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#0284c7',
    padding: 16,
    marginBottom: 16
  },
  pendingAssemblyBoxTitle: {
    color: '#38bdf8',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 6
  },
  pendingAssemblyBoxText: {
    color: '#94a3b8',
    fontSize: 13,
    lineHeight: 18
  },
  forumHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  emptyCommentsBox: {
    backgroundColor: '#0f172a',
    padding: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 12
  },
  emptyCommentsText: {
    color: '#94a3b8',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18
  },
  commentCard: {
    backgroundColor: '#0f172a',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#1e293b'
  },
  myCommentCard: {
    borderColor: '#0284c7'
  },
  commentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6
  },
  commentAuthor: {
    color: '#f8fafc',
    fontSize: 13,
    fontWeight: '700'
  },
  myCommentBadge: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '600'
  },
  stanceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6
  },
  stanceBadgeText: {
    fontSize: 11,
    fontWeight: '700'
  },
  commentContent: {
    color: '#cbd5e1',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 6
  },
  commentImageAttachment: {
    width: '100%',
    height: 160,
    borderRadius: 8,
    marginBottom: 6
  },
  commentDate: {
    color: '#64748b',
    fontSize: 11,
    textAlign: 'right'
  },
  addCommentBox: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    paddingTop: 12
  },
  addCommentLabel: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 8
  },
  stancePillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10
  },
  stancePill: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8
  },
  stancePillSelected: {
    backgroundColor: '#0284c7',
    borderColor: '#38bdf8'
  },
  stancePillText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600'
  },
  stancePillTextSelected: {
    color: '#ffffff',
    fontWeight: '700'
  },
  commentTextInput: {
    backgroundColor: '#0f172a',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    padding: 10,
    color: '#ffffff',
    fontSize: 13,
    minHeight: 65,
    textAlignVertical: 'top',
    marginBottom: 8
  },
  attachmentPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    backgroundColor: '#0f172a',
    padding: 6,
    borderRadius: 8
  },
  attachmentThumb: {
    width: 36,
    height: 36,
    borderRadius: 4
  },
  attachmentLabel: {
    color: '#cbd5e1',
    fontSize: 12,
    flex: 1
  },
  removeAttachmentText: {
    color: '#ef4444',
    fontSize: 12,
    fontWeight: '600'
  },
  commentActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  attachButton: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8
  },
  attachButtonText: {
    color: '#94a3b8',
    fontSize: 12,
    fontWeight: '600'
  },
  sendCommentButton: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    flex: 1,
    alignItems: 'center'
  },
  sendCommentButtonDisabled: {
    opacity: 0.5
  },
  sendCommentButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700'
  },
  commentImageTouchable: {
    marginTop: 8,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  imageTapHint: {
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingVertical: 4,
    alignItems: 'center',
  },
  imageTapHintText: {
    color: '#93c5fd',
    fontSize: 11,
    fontWeight: '600',
  },
  replyCommentBtn: {
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  replyCommentBtnText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  replyingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    borderColor: 'rgba(56, 189, 248, 0.3)',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
  },
  replyingText: {
    color: '#cbd5e1',
    fontSize: 12,
    flex: 1,
  },
  replyingAuthor: {
    color: '#38bdf8',
    fontWeight: 'bold',
  },
  cancelReplyBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cancelReplyText: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600',
  },
  refreshForumBtn: {
    backgroundColor: 'rgba(56, 189, 248, 0.1)',
    borderColor: 'rgba(56, 189, 248, 0.3)',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  refreshForumBtnText: {
    color: '#38bdf8',
    fontSize: 11,
    fontWeight: '700',
  },
  mentionHighlight: {
    color: '#38bdf8',
    fontWeight: '700',
  },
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
  concludeContainer: {
    marginTop: 15,
    marginBottom: 5,
    width: '100%',
    alignItems: 'center',
  },
  concludeBtn: {
    backgroundColor: '#0284c7',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0284c7',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 3,
  },
  concludeBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  concludeNote: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
    paddingHorizontal: 10,
  },
  graceLockedCard: {
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
    marginBottom: 20,
  },
  graceLockedIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
    position: 'relative',
  },
  graceLockedIcon: {
    fontSize: 28,
  },
  graceLockedBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#fbbf24',
    borderRadius: 10,
    width: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  graceLockedTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#f8fafc',
    marginBottom: 8,
    textAlign: 'center',
  },
  graceLockedSubtitle: {
    fontSize: 13.5,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  graceLockedNotice: {
    flexDirection: 'row',
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
    width: '100%',
  },
  graceLockedNoticeText: {
    flex: 1,
    color: '#bae6fd',
    fontSize: 12.5,
    lineHeight: 18,
  },
  graceLockedTimerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.2)',
  },
  graceLockedTimerLabel: {
    fontSize: 12,
    color: '#cbd5e1',
    marginRight: 6,
  },
  graceLockedTimerValue: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#fbbf24',
    fontVariant: ['tabular-nums'],
  },
  throttleNoticeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  throttleNoticeIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  throttleNoticeText: {
    flex: 1,
    fontSize: 12.5,
    color: '#fbbf24',
    lineHeight: 17,
    fontWeight: '500',
  },
});
