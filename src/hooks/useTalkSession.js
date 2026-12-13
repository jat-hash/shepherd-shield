import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState, Room, RoomEvent, Track } from 'livekit-client';
import { base44 } from '@/api/base44Client';
import { localLink } from '@/lib/localLink';
import { createSilentCarrier } from '@/lib/silentCarrier';

/**
 * Talk session engine.
 *
 * The radio chooses its transport automatically: when a native local-link
 * bridge reports nearby devices, voice goes direct device-to-device; otherwise
 * it travels over the internet through LiveKit. If data drops, the session
 * stops relying on the internet, keeps looking for a direct link, and rejoins
 * the internet channel by itself as soon as a connection returns.
 */

export const TALK_STATUS = {
  ONLINE: 'online',
  OFFLINE: 'offline',
  SEARCHING: 'searching',
  DISCONNECTED: 'disconnected',
};

export const TALK_TRANSPORT = {
  DIRECT: 'direct',
  INTERNET: 'internet',
  NONE: 'none',
};

// This device's own radio identity suffix. Two devices signed in as the same
// member must both stay connected, so each joins under its own identity.
const DEVICE_KEY = 'shepherd-radio-device';
// Chosen speaker for the radio voice (a Bluetooth headset, a car kit, …).
const OUTPUT_KEY = 'shepherd-radio-output';
// Chosen microphone: the paired Bluetooth radio's own mic, so talking through
// the radio does not fall back to the phone's mic.
const INPUT_KEY = 'shepherd-radio-input';

// The radio always runs on the low-bandwidth voice preset: a fraction of the
// data, with silence suppression, so it keeps working on a weak connection.
const AUDIO_PRESET = { maxBitrate: 20000, dtx: true, red: true };

// Command and emergency channels take priority over ordinary traffic: their
// voice is played at full volume whatever the volume setting, and their
// microphone is sent with extra redundancy so it survives a weak connection.
const PRIORITY_CHANNEL_TYPES = new Set(['emergency', 'supervisors', 'management']);
export const isPriorityChannelType = (type) =>
  PRIORITY_CHANNEL_TYPES.has(String(type || '').trim().toLowerCase());
const AUDIO_PRESET_PRIORITY = { maxBitrate: 24000, dtx: true, red: true };
const readStored = (key) => {
  try {
    return localStorage.getItem(key) || '';
  } catch (_) {
    return '';
  }
};
const canPickOutput = () =>
  typeof window !== 'undefined' &&
  !!window.HTMLMediaElement?.prototype &&
  'setSinkId' in window.HTMLMediaElement.prototype;
const getDeviceId = () => {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = Math.random().toString(36).slice(2, 10);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch (_) {
    return 'device';
  }
};

export const isBrowserOffline = () =>
  typeof navigator !== 'undefined' && navigator.onLine === false;

// Noise cleanup applied to the microphone itself, so everything the team hears
// is already cleaned: echo cancellation, background noise suppression, mono
// capture, and — on browsers that offer it — voice isolation, which filters
// everything that is not a voice.
const micCleanup = (deviceId) => {
  const options = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    // A headset mic is always one channel; asking for the same keeps Bluetooth
    // hands-free audio from arriving as a hollow, doubled voice.
    channelCount: 1,
  };
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Chrome|Chromium|Edg\//.test(ua)) options.voiceIsolation = true;
  // A chosen device (the paired Bluetooth radio) is used when the browser can
  // open it, and the microphone falls back to the phone's own if it cannot.
  if (deviceId) options.deviceId = { exact: deviceId };
  return options;
};

// How hard this device drives its microphone. A radio sits in a pocket or on a
// belt, often far from the mouth, so the transmit level has to be adjustable
// well above what the device's own automatic gain settles on.
const BOOST_KEY = 'shepherd-radio-mic-boost';
const MIC_BOOST_MAX = 3;

// Clarity chain for the outgoing voice, which matters most on a Bluetooth
// headset mic in a noisy room: rumble and hiss either side of speech are cut,
// the presence band that carries consonants is lifted, the level is driven up,
// and a compressor then holds it steady so a quiet talker still comes through
// and a loud room never swamps the words.
const buildVoiceChain = (ctx, source, boost, destination) => {
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 110;
  highpass.Q.value = 0.7;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 9500;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2600;
  presence.Q.value = 1;
  presence.gain.value = 4;

  const gainNode = ctx.createGain();
  gainNode.gain.value = boost;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -22;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.2;

  source
    .connect(highpass)
    .connect(lowpass)
    .connect(presence)
    .connect(gainNode)
    .connect(compressor)
    .connect(destination);
  return gainNode;
};
const readBoost = () => {
  try {
    const value = parseFloat(localStorage.getItem(BOOST_KEY));
    if (Number.isFinite(value) && value >= 1) return Math.min(MIC_BOOST_MAX, value);
  } catch (_) {
    /* storage may be blocked */
  }
  return 1;
};

// One audio context for the whole app: the voice chain is built once and keeps
// running between transmissions, so a press never waits for a new one.
let sharedCtx = null;
const getSharedContext = () => {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    try {
      sharedCtx = new AudioCtx();
    } catch (_) {
      return null;
    }
  }
  return sharedCtx;
};

// How long the microphone stays ready after a transmission, so talking again
// is instant without holding the microphone open all shift.
const MIC_IDLE_MS = 180000;

// The microphone itself, opened ahead of the press when the device allows it.
const acquireStream = async (deviceId) => {
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: micCleanup(deviceId) });
    } catch (_) {
      /* the paired radio may be out of range — the phone's own mic takes over */
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: micCleanup() });
};

// Closes a ready microphone for good: when the radio ends, the input device
// changes, or the channel has been quiet long enough.
const releaseWarmMic = (warm) => {
  if (!warm) return;
  const { room, publication, track, stream } = warm;
  if (publication?.track) {
    try {
      room?.localParticipant?.unpublishTrack(publication.track)?.catch?.(() => {});
    } catch (_) {
      /* already unpublished */
    }
  }
  if (track) {
    try {
      track.stop();
    } catch (_) {}
  }
  stream?.getTracks?.().forEach((item) => {
    try {
      item.stop();
    } catch (_) {}
  });
};

// Who hears this device's transmissions: an empty list is the whole channel,
// a list of member emails is a temporary private contact.
const normalizeAudience = (value) => {
  if (!value || value === 'everyone' || value === 'none') return [];
  const list = Array.isArray(value) ? value : [value];
  return Array.from(
    new Set(
      list
        .map((entry) => String(entry || '').split('#')[0].toLowerCase())
        .filter(Boolean)
    )
  );
};

const mapPeer = (peer) => ({
  id: peer?.id || peer?.name || 'peer',
  name: peer?.name || 'Team member',
  speaking: !!peer?.speaking,
});

export default function useTalkSession(channelId, options = {}) {
  // True while the member is on a command or emergency channel.
  const priorityRef = useRef(!!options.priority);
  priorityRef.current = !!options.priority;
  // Called on this device when a team leader removes it from the channel.
  const onKickedRef = useRef(options.onKicked);
  onKickedRef.current = options.onKicked;
  const [status, setStatus] = useState(TALK_STATUS.DISCONNECTED);
  const [transport, setTransport] = useState(TALK_TRANSPORT.NONE);
  const [networkOffline, setNetworkOffline] = useState(isBrowserOffline());
  const [participants, setParticipants] = useState([]);
  const [activeSpeakerIds, setActiveSpeakerIds] = useState([]);
  // Who is holding the microphone open right now — the exact push-to-talk
  // state, which is instant on a headset button press unlike audio detection.
  const [talkerIds, setTalkerIds] = useState([]);
  const [transmitting, setTransmitting] = useState(false);
  const [nearbyPeers, setNearbyPeers] = useState([]);
  const [setupRequired, setSetupRequired] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [error, setError] = useState(null);
  const [audience, setAudienceState] = useState([]);
  // A team leader can close this device's microphone from their own phone (a
  // hot mic left open on the channel). It stays closed until they release it.
  const [micLocked, setMicLocked] = useState(null);
  // A member who is calling this device privately, so the reply can go back to
  // them and the panel can say whose call is being answered.
  const [privateFrom, setPrivateFrom] = useState(null);
  // Bumped whenever the channel has to be reopened from scratch.
  const [sessionKey, setSessionKey] = useState(0);
  // How loudly the team hears this device, remembered between shifts.
  const [micBoost, setMicBoostState] = useState(readBoost);
  const micBoostRef = useRef(micBoost);

  // The ready microphone: the open stream, its level/clarity chain and the
  // published (muted) track, kept between presses so talking is instant.
  const warmMicRef = useRef(null);
  const idleMicTimerRef = useRef(null);

  const roomRef = useRef(null);
  const volumeRef = useRef(1);
  const localRef = useRef(false);
  const directTryingRef = useRef(false);
  const transmittingRef = useRef(false);
  const audioContainerRef = useRef(null);
  const upgradeToDirectRef = useRef(null);
  const audienceRef = useRef([]);
  const selfEmailRef = useRef(null);
  const mutedRef = useRef(new Set());
  // Who each member's current transmission is addressed to, so a voice that is
  // not meant for this device is never even received.
  const senderAudienceRef = useRef(new Map());
  const announceRef = useRef(null);
  // A private contact is temporary: it drops back to the whole channel on its own.
  const privateTimerRef = useRef(null);
  const lastAlertRef = useRef(0);
  const connectingRef = useRef(false);
  const configBlockedRef = useRef(false);
  // Failed join attempts back off, so a radio server that is refusing
  // connections is not hammered (which only keeps it refusing).
  const connectFailuresRef = useRef(0);
  const nextAttemptRef = useRef(0);
  // Where the radio voice is played. Kept across sessions so a paired headset
  // stays the speaker on the next shift too.
  const outputRef = useRef('');
  const [outputDeviceId, setOutputDeviceId] = useState('');
  const [audioOutputs, setAudioOutputs] = useState([]);
  // The microphone side of the same pairing — the radio's own mic.
  const inputRef = useRef('');
  const [inputDeviceId, setInputDeviceId] = useState('');
  const [audioInputs, setAudioInputs] = useState([]);

  // Every time another member keys their microphone this phone buzzes, so a
  // transmission is felt the moment it starts, the way a radio keys up.
  const keyedRef = useRef(new Set());
  useEffect(() => {
    const keyedNow = new Set(
      participants.filter((member) => member.speaking).map((member) => member.id)
    );
    const freshKey = Array.from(keyedNow).some((id) => !keyedRef.current.has(id));
    keyedRef.current = keyedNow;
    if (!freshKey) return;
    try { navigator.vibrate?.(70); } catch (_) {}
    try { window.base44NativeBridge?.haptics?.impact('medium'); } catch (_) {}
  }, [participants]);

  const refreshDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioOutputs(devices.filter((device) => device.kind === 'audiooutput' && !!device.deviceId));
      // Inputs only carry a useful name once the microphone has been allowed.
      setAudioInputs(
        devices.filter((device) => device.kind === 'audioinput' && !!device.deviceId && !!device.label)
      );
    } catch (_) {
      setAudioOutputs([]);
      setAudioInputs([]);
    }
  }, []);

  const selectOutput = useCallback(async (deviceId) => {
    const value = deviceId === 'default' ? '' : deviceId || '';
    outputRef.current = value;
    setOutputDeviceId(value);
    try {
      localStorage.setItem(OUTPUT_KEY, value);
    } catch (_) {
      /* storage may be blocked */
    }
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.switchActiveDevice('audiooutput', value || 'default');
    } catch (_) {
      /* this browser cannot choose a speaker */
    }
  }, []);

  const selectInput = useCallback((deviceId) => {
    const value = deviceId === 'default' ? '' : deviceId || '';
    inputRef.current = value;
    setInputDeviceId(value);
    try {
      localStorage.setItem(INPUT_KEY, value);
    } catch (_) {
      /* storage may be blocked */
    }
    // The ready microphone belongs to the previous device.
    const warm = warmMicRef.current;
    warmMicRef.current = null;
    releaseWarmMic(warm);
  }, []);

  // The transmit level can be pushed up on the spot, even mid-transmission.
  const setMicBoost = useCallback((value) => {
    const next = Math.min(MIC_BOOST_MAX, Math.max(1, Number(value) || 1));
    micBoostRef.current = next;
    setMicBoostState(next);
    try {
      localStorage.setItem(BOOST_KEY, String(next));
    } catch (_) {
      /* storage may be blocked */
    }
    const warm = warmMicRef.current;
    if (warm?.gainNode) {
      try {
        warm.gainNode.gain.value = next;
      } catch (_) {
        /* the gain stage is already closed */
      }
    }
  }, []);

  const releaseMic = useCallback(() => {
    if (idleMicTimerRef.current) {
      clearTimeout(idleMicTimerRef.current);
      idleMicTimerRef.current = null;
    }
    const warm = warmMicRef.current;
    warmMicRef.current = null;
    releaseWarmMic(warm);
  }, []);

  // The microphone stays ready for a few minutes after a transmission, so the
  // next press talks straight away, then it is let go.
  const keepMicReady = useCallback(() => {
    if (idleMicTimerRef.current) clearTimeout(idleMicTimerRef.current);
    idleMicTimerRef.current = setTimeout(() => {
      idleMicTimerRef.current = null;
      const warm = warmMicRef.current;
      warmMicRef.current = null;
      releaseWarmMic(warm);
    }, MIC_IDLE_MS);
  }, []);

  // Opens the microphone before anyone presses talk, so the press has almost
  // nothing left to do. Only runs once the member has already allowed it.
  const warmMicrophone = useCallback(async () => {
    if (micLocked) return;
    const room = roomRef.current;
    if (!room || room.state !== ConnectionState.Connected) return;
    const ready = warmMicRef.current;
    if (ready && ready.room === room && ready.stream.active) return;
    if (ready) releaseMic();
    try {
      if (!navigator.permissions?.query) return;
      const status = await navigator.permissions.query({ name: 'microphone' });
      if (status.state !== 'granted') return;
    } catch (_) {
      return;
    }
    if (warmMicRef.current) return;
    const deviceId = inputRef.current || '';
    try {
      const stream = await acquireStream(deviceId);
      if (warmMicRef.current) {
        stream.getTracks().forEach((item) => {
          try {
            item.stop();
          } catch (_) {}
        });
        return;
      }
      warmMicRef.current = { room, deviceId, stream, track: null, gainNode: null, publication: null };
    } catch (_) {
      /* the press opens it instead */
    }
  }, [releaseMic, micLocked]);

  // The ready microphone is published once and then only muted or unmuted,
  // which is what makes every press after the first instant.
  const openMicrophone = useCallback(async (room) => {
    const deviceId = inputRef.current || '';
    let warm = warmMicRef.current;
    if (warm && (warm.room !== room || warm.deviceId !== deviceId || !warm.stream.active)) {
      releaseWarmMic(warm);
      warmMicRef.current = null;
      warm = null;
    }
    if (!warm) {
      const stream = await acquireStream(deviceId);
      warm = { room, deviceId, stream, track: null, gainNode: null, publication: null };
      warmMicRef.current = warm;
    }
    if (warm.publication) return warm;

    const ctx = getSharedContext();
    let track = warm.stream.getAudioTracks()[0];
    if (ctx) {
      try {
        await ctx.resume();
      } catch (_) {
        /* the next tap resumes it */
      }
      // A suspended context publishes silence, so the raw microphone goes out
      // instead: audible, just without the extra level and clarity processing.
      if (ctx.state === 'running') {
        const destination = ctx.createMediaStreamDestination();
        warm.gainNode = buildVoiceChain(
          ctx,
          ctx.createMediaStreamSource(warm.stream),
          micBoostRef.current,
          destination
        );
        track = destination.stream.getAudioTracks()[0];
      }
    }
    warm.track = track;

    // Anything still published as the microphone would be a second, unboosted
    // voice on the channel.
    const existing = room.localParticipant.getTrackPublication?.(Track.Source.Microphone);
    if (existing?.track) {
      try {
        await room.localParticipant.unpublishTrack(existing.track);
      } catch (_) {
        /* already gone */
      }
    }
    warm.publication = await room.localParticipant.publishTrack(track, {
      name: 'microphone',
      source: Track.Source.Microphone,
      audioPreset: priorityRef.current ? AUDIO_PRESET_PRIORITY : AUDIO_PRESET,
    });
    return warm;
  }, []);

  // A radio paired (or unpaired) mid-shift has to appear in the list.
  useEffect(() => {
    outputRef.current = readStored(OUTPUT_KEY);
    setOutputDeviceId(outputRef.current);
    inputRef.current = readStored(INPUT_KEY);
    setInputDeviceId(inputRef.current);
    refreshDevices();
    const onDeviceChange = () => refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
  }, [refreshDevices]);

  // Once the radio is live the microphone is allowed, so device names appear.
  useEffect(() => {
    if (status === TALK_STATUS.ONLINE) refreshDevices();
  }, [status, refreshDevices]);

  // A phone suspends a page that is not playing anything, which cuts the radio
  // off the moment the screen locks or another app opens. Holding a silent loop
  // open keeps the channel joined and its voice audible while backgrounded.
  // The same loop holds the audio link to a paired Bluetooth radio open, so it
  // keeps running on that radio even while the phone has no service — the radio
  // stays linked to the earpiece instead of dropping back to the phone speaker.
  useEffect(() => {
    if (transport !== TALK_TRANSPORT.INTERNET && !outputDeviceId) return undefined;
    const carrier = createSilentCarrier({ sinkId: outputRef.current });
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing';
      } catch (_) {
        /* unsupported playback state */
      }
    }
    const keepAlive = () => carrier.keepAlive();
    const timer = setInterval(keepAlive, 15000);
    document.addEventListener('visibilitychange', keepAlive);
    window.addEventListener('pageshow', keepAlive);
    window.addEventListener('focus', keepAlive);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', keepAlive);
      window.removeEventListener('pageshow', keepAlive);
      window.removeEventListener('focus', keepAlive);
      carrier.dispose();
    };
  }, [transport, outputDeviceId]);

  // Anyone the current speaker is not addressing stays silenced, even though
  // the channel itself carries their voice to every joined device.
  const applyVolume = (room, value) => {
    const selfEmail = String(selfEmailRef.current || '').split('#')[0].toLowerCase();
    room?.remoteParticipants?.forEach((participant) => {
      // Another session of this same member (a second phone, a tab, the preview)
      // is never played back here — that is exactly hearing your own voice.
      const ownSession =
        !!selfEmail && String(participant.identity || '').split('#')[0].toLowerCase() === selfEmail;
      const silenced = ownSession || mutedRef.current.has(participant.identity);
      // A command or emergency channel is heard at full volume even when the
      // volume slider is turned down: a weak transmission still comes through.
      const level = priorityRef.current ? Math.max(value, 1) : value;
      try {
        participant.setVolume(silenced ? 0 : level);
      } catch (_) {
        /* participant may already be gone */
      }
    });
  };

  // Switching onto (or off) a command channel changes how loudly the channel is
  // heard, so the live participants are levelled again straight away.
  useEffect(() => {
    applyVolume(roomRef.current, volumeRef.current);
  }, [options.priority]);

  // A voice that is not addressed to this device is unsubscribed at the track
  // level: it never reaches the speaker at all, so a private call cannot be
  // heard by the rest of the channel.
  const setSenderSubscribed = (participant, subscribed) => {
    try {
      participant?.trackPublications?.forEach?.((publication) => {
        if (publication.kind !== 'audio') return;
        if (publication.source && publication.source !== Track.Source.Microphone) return;
        publication.setSubscribed?.(subscribed);
      });
    } catch (_) {
      /* the participant may already be gone */
    }
  };

  // Keeps this device in step with who the speaker is addressing: silenced and
  // unsubscribed when the call is for someone else, played again the moment it
  // is addressed here or goes back to the whole channel.
  const applySenderAudience = (room, participant, targets, { resubscribe = true } = {}) => {
    if (!participant) return;
    const selfEmail = String(selfEmailRef.current || '').split('#')[0].toLowerCase();
    const meantForMe = targets.length === 0 || targets.includes(selfEmail);
    senderAudienceRef.current.set(participant.identity, targets);
    if (meantForMe) mutedRef.current.delete(participant.identity);
    else mutedRef.current.add(participant.identity);
    // Silenced first: it is instant, and covers the moment before the
    // subscription change lands.
    applyVolume(room, volumeRef.current);
    if (resubscribe) setSenderSubscribed(participant, meantForMe);
  };

  // While a press is held the address is repeated, so a device that joined late
  // or missed the first message still learns who the transmission is for.
  const announceLoopRef = useRef(null);
  const stopAnnounceLoop = () => {
    if (announceLoopRef.current) {
      clearInterval(announceLoopRef.current);
      announceLoopRef.current = null;
    }
  };
  const startAnnounceLoop = () => {
    stopAnnounceLoop();
    announceLoopRef.current = setInterval(() => {
      if (!transmittingRef.current) {
        stopAnnounceLoop();
        return;
      }
      announceRef.current?.(audienceRef.current);
    }, 2000);
  };

  useEffect(() => {
    if (!channelId) return undefined;

    let cancelled = false;
    let rebuildTimer = null;
    // A previous join attempt belongs to the room being replaced.
    connectingRef.current = false;

    // A channel that drops is reopened from scratch — a brand-new room with a
    // fresh token — instead of reviving a stale connection that can stay dead.
    const scheduleRebuild = (delay = 5000) => {
      if (rebuildTimer || cancelled) return;
      rebuildTimer = setTimeout(() => {
        rebuildTimer = null;
        if (!cancelled) setSessionKey((key) => key + 1);
      }, delay);
    };

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: micCleanup(inputRef.current),
    });
    roomRef.current = room;
    localRef.current = false;
    setStatus(TALK_STATUS.SEARCHING);
    setSetupRequired(false);
    configBlockedRef.current = false;
    setAudioBlocked(false);
    setError(null);
    setParticipants([]);
    setActiveSpeakerIds([]);
    setTalkerIds([]);
    setTransport(TALK_TRANSPORT.NONE);
    mutedRef.current = new Set();
    senderAudienceRef.current = new Map();
    audienceRef.current = [];
    setAudienceState([]);
    setPrivateFrom(null);

    // Remote audio only reaches the speakers once its track is attached to a
    // media element, so this hidden holder keeps every incoming voice stream.
    const audioContainer = document.createElement('div');
    audioContainer.style.display = 'none';
    document.body.appendChild(audioContainer);
    audioContainerRef.current = audioContainer;

    // Tells everyone on the channel who this transmission is for, so devices
    // that are not addressed keep the speaker silenced.
    const announceAudience = async (value) => {
      if (localRef.current) return;
      const targets = normalizeAudience(value);
      try {
        await room.localParticipant.publishData(
          new TextEncoder().encode(
            JSON.stringify({ targets, audience: targets[0] || 'everyone' })
          ),
          { reliable: true, topic: 'radio-audience' }
        );
      } catch (_) {
        /* the room may already be gone */
      }
    };
    announceRef.current = announceAudience;

    // A private contact only lasts while it is being used: after a couple of
    // quiet minutes the radio returns to the whole channel by itself.
    const armPrivateExpiry = (email) => {
      if (privateTimerRef.current) clearTimeout(privateTimerRef.current);
      privateTimerRef.current = setTimeout(() => {
        privateTimerRef.current = null;
        if (transmittingRef.current) {
          armPrivateExpiry(email);
          return;
        }
        const current = normalizeAudience(audienceRef.current);
        // The member changed the selection themselves — leave it alone.
        if (current.length !== 1 || current[0] !== email) return;
        audienceRef.current = [];
        setAudienceState([]);
        setPrivateFrom(null);
      }, 120000);
    };

    // A private call is answered privately: the reply goes back to whoever
    // called, so the team never hears it. The channel itself stays on, so the
    // rest of the team can still reach this device and everyone else is heard.
    const answerPrivateCall = (email, name) => {
      if (!email) return;
      setPrivateFrom({ email, name: name || email });
      const current = normalizeAudience(audienceRef.current);
      // Already talking to this member: just keep the contact alive.
      if (current.length > 0) {
        if (current.length === 1 && current[0] === email) armPrivateExpiry(email);
        return;
      }
      audienceRef.current = [email];
      setAudienceState([email]);
      armPrivateExpiry(email);
    };

    // A member pressing push-to-talk (headset button or on-screen) opens their
    // microphone, so the open microphone is the reliable "talking" signal.
    const micOpen = (participant) => {
      try {
        if (typeof participant.isMicrophoneEnabled === 'boolean') {
          return participant.isMicrophoneEnabled;
        }
      } catch (_) {
        /* the participant may already be gone */
      }
      return !!participant.isSpeaking;
    };

    // One row per member, never one per device: identities carry a device
    // suffix, so the same person on two devices (or a leftover session) would
    // otherwise be listed again and again.
    const syncParticipants = () => {
      if (localRef.current) return;
      const selfEmail = String(selfEmailRef.current || '').split('#')[0].toLowerCase();
      const byMember = new Map();
      room.remoteParticipants.forEach((participant) => {
        const email = String(participant.identity || '').split('#')[0].toLowerCase();
        if (!email) return;
        // This member's own other devices are not teammates — the panel already
        // shows "you" once, so they must never add another row.
        if (selfEmail && email === selfEmail) return;
        const talking = micOpen(participant);
        const existing = byMember.get(email);
        if (existing) {
          existing.speaking = existing.speaking || talking;
          return;
        }
        byMember.set(email, {
          id: email,
          name: participant.name || email,
          speaking: talking,
        });
      });
      const list = Array.from(byMember.values());
      setParticipants(list);
      setTalkerIds(list.filter((member) => member.speaking).map((member) => member.id));
    };

    room
      .on(RoomEvent.ParticipantConnected, () => {
        syncParticipants();
        // Someone who joined mid-transmission still needs to know who it is for.
        if (transmittingRef.current) announceAudience(audienceRef.current);
      })
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        // A member who drops is not silenced for good: the same device rejoins
        // under the same identity, and must be heard again.
        if (participant?.identity) {
          mutedRef.current.delete(participant.identity);
          senderAudienceRef.current.delete(participant.identity);
        }
        syncParticipants();
      })

      .on(RoomEvent.TrackMuted, (publication, participant) => {
        // A speaker who stopped transmitting releases any silence we held.
        if (publication?.kind === 'audio' && participant) {
          // The microphone is closed between presses, so the track goes back to
          // its default state for the next public transmission. The address
          // stays on record: only the speaker choosing Everyone lifts it.
          setSenderSubscribed(participant, true);
        }
        syncParticipants();
      })
      .on(RoomEvent.TrackUnmuted, (publication, participant) => {
        // A press starts here: whoever this member last addressed still governs.
        if (publication?.kind === 'audio' && participant) {
          const known = senderAudienceRef.current.get(participant.identity);
          if (known) applySenderAudience(room, participant, known);
        }
        syncParticipants();
      })
      .on(RoomEvent.TrackPublished, (publication, participant) => {
        if (publication?.kind === 'audio' && participant) {
          const known = senderAudienceRef.current.get(participant.identity);
          if (known) applySenderAudience(room, participant, known);
        }
        syncParticipants();
      })
      .on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
        if (track.kind !== 'audio') return;
        const element = track.attach();
        element.autoplay = true;
        element.setAttribute('playsinline', 'true');
        audioContainer.appendChild(element);
        // A voice that arrives after the speaker was chosen still belongs on it.
        if (outputRef.current) {
          try {
            element.setSinkId?.(outputRef.current)?.catch?.(() => {});
          } catch (_) {
            /* this browser cannot choose a speaker */
          }
        }
        // A voice that arrives while it is addressed to someone else stays
        // silent here, even though the track just subscribed.
        const known = senderAudienceRef.current.get(participant.identity);
        // Volume only here: changing the subscription from inside a subscribe
        // event would start a loop of subscribing and unsubscribing.
        if (known) applySenderAudience(room, participant, known, { resubscribe: false });
        else applyVolume(room, volumeRef.current);
      })
      .on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((element) => element.remove());
      })
      // A transmission ends by closing the speaker's microphone track, so the
      // row has to be re-read here as well, or the channel keeps showing that
      // member as still talking.
      .on(RoomEvent.TrackUnpublished, () => syncParticipants())
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        setAudioBlocked(!room.canPlaybackAudio);
      })
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        if (localRef.current) return;
        const speaking = (speakers || []).map((speaker) => speaker.identity);
        setActiveSpeakerIds(
          speaking.map((identity) => String(identity).split('#')[0].toLowerCase())
        );
        syncParticipants();
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        if (!participant || localRef.current) return;
        let message = null;
        try {
          message = JSON.parse(new TextDecoder().decode(payload));
        } catch (_) {
          return;
        }
        const selfEmail = String(selfEmailRef.current || '').split('#')[0].toLowerCase();

        // A leader closing (or releasing) this device's microphone.
        if (topic === 'radio-mic-control') {
          const target = String(message?.target_email || '').split('#')[0].toLowerCase();
          if (!selfEmail || target !== selfEmail) return;
          if (!message?.muted) {
            setMicLocked(null);
            setError(null);
            return;
          }
          transmittingRef.current = false;
          setTransmitting(false);
          stopAnnounceLoop();
          setMicLocked(message?.by || 'A team leader');
          announceRef.current?.('none');
          const warm = warmMicRef.current;
          if (warm?.publication) {
            warm.publication.mute().catch(() => {});
          } else {
            room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          }
          return;
        }

        // A leader removing this device from the channel.
        if (topic === 'radio-kick') {
          const target = String(message?.target_email || '').split('#')[0].toLowerCase();
          if (!selfEmail || target !== selfEmail) return;
          transmittingRef.current = false;
          setTransmitting(false);
          stopAnnounceLoop();
          onKickedRef.current?.({ by: message?.by || 'A team leader' });
          return;
        }

        // A leader resetting this device's radio: the channel drops and reopens
        // on its own, so the member stays on it with a clean microphone.
        if (topic === 'radio-reset') {
          const target = String(message?.target_email || '').split('#')[0].toLowerCase();
          if (!selfEmail || target !== selfEmail) return;
          transmittingRef.current = false;
          setTransmitting(false);
          stopAnnounceLoop();
          setMicLocked(null);
          const warm = warmMicRef.current;
          if (warm?.publication) {
            warm.publication.mute().catch(() => {});
          }
          setSessionKey((key) => key + 1);
          return;
        }

        if (topic !== 'radio-audience') return;
        // No target (or 'everyone') is the whole channel; otherwise the member
        // addressed this transmission at one or more specific people.
        const rawTargets = message?.targets ?? message?.audience;
        const targets = normalizeAudience(rawTargets);
        const meantForMe = targets.length === 0 || targets.includes(selfEmail);
        if (meantForMe && targets.length > 0) {
          const senderEmail = String(participant.identity || '').split('#')[0].toLowerCase();
          answerPrivateCall(senderEmail, participant.name);
        }
        applySenderAudience(room, participant, targets);
      })
      .on(RoomEvent.Reconnecting, () => setStatus(TALK_STATUS.SEARCHING))
      .on(RoomEvent.Reconnected, () => {
        if (localRef.current) return;
        setTransport(TALK_TRANSPORT.INTERNET);
        setStatus(TALK_STATUS.ONLINE);
      })
      // The room's own state is the truth: whatever else happened, a live
      // connection reads as online and never as a stale "offline".
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (localRef.current) return;
        if (state === ConnectionState.Connected) {
          setTransport(TALK_TRANSPORT.INTERNET);
          setStatus(TALK_STATUS.ONLINE);
          setError(null);
        } else if (state === ConnectionState.Reconnecting) {
          setStatus(TALK_STATUS.SEARCHING);
        }
      })
      .on(RoomEvent.Disconnected, () => {
        if (roomRef.current === room && !localRef.current) {
          setStatus(TALK_STATUS.DISCONNECTED);
          setTransport(TALK_TRANSPORT.NONE);
          scheduleRebuild();
        }
      });

    /**
     * Direct device-to-device. Only a native build can provide the bridge, so
     * without one this reports "not available" and the internet transport runs.
     */
    const startDirect = async () => {
      if (localRef.current || directTryingRef.current) return localRef.current;
      if (!localLink.isAvailable()) return false;

      directTryingRef.current = true;
      try {
        const started = await localLink.start(`channel:${channelId}`);
        if (!started || cancelled) return false;
        localRef.current = true;
        setTransport(TALK_TRANSPORT.DIRECT);
        setStatus(TALK_STATUS.ONLINE);
        const peers = await localLink.peers();
        setNearbyPeers(peers);
        setParticipants(peers.map(mapPeer));
        return true;
      } catch (_) {
        return false;
      } finally {
        directTryingRef.current = false;
      }
    };

    const connectInternet = async () => {
      // One attempt at a time — the retry loop and a wake-up can overlap.
      if (connectingRef.current) return false;
      connectingRef.current = true;
      try {
        const response = await base44.functions.invoke('livekitToken', {
          channel_id: channelId,
          device_id: getDeviceId(),
        });
        const data = response?.data || {};
        if (cancelled) return false;

        if (data.code === 'not_configured') {
          configBlockedRef.current = true;
          setSetupRequired(true);
          setTransport(TALK_TRANSPORT.NONE);
          setStatus(TALK_STATUS.DISCONNECTED);
          return false;
        }
        if (data.code === 'credentials_rejected' || data.error) {
          if (data.code === 'credentials_rejected') configBlockedRef.current = true;
          setError(data.error || 'The radio could not prepare this channel.');
          setTransport(TALK_TRANSPORT.NONE);
          setStatus(TALK_STATUS.DISCONNECTED);
          // An out-of-minutes project refuses every join, so retrying every few
          // seconds only hammers it; a minute between attempts is enough to pick
          // the channel back up once minutes are added.
          if (!configBlockedRef.current) {
            scheduleRebuild(data.code === 'quota_exceeded' || data.code === 'rate_limited' ? 60000 : 5000);
          }
          return false;
        }

        selfEmailRef.current = data.identity || selfEmailRef.current;
        await room.connect(data.url, data.token);
        if (cancelled) return false;

        // Return the voice to the speaker this member picked (e.g. their headset).
        if (outputRef.current) {
          await room
            .switchActiveDevice('audiooutput', outputRef.current)
            .catch(() => {});
        }

        await room.startAudio().catch(() => {});
        // Register the channel as a media session so the device keeps the radio
        // audio running when the screen locks or the app moves to the background.
        if ('mediaSession' in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: 'Team Radio',
              artist: 'Shepherd Shield',
              album: 'Live channel',
            });
            navigator.mediaSession.playbackState = 'playing';
          } catch (_) {
            /* unsupported metadata format */
          }
        }
        applyVolume(room, volumeRef.current);
        setAudioBlocked(!room.canPlaybackAudio);
        setTransport(TALK_TRANSPORT.INTERNET);
        setNetworkOffline(false);
        setStatus(TALK_STATUS.ONLINE);
        setError(null);
        connectFailuresRef.current = 0;
        nextAttemptRef.current = 0;
        syncParticipants();
        return true;
      } catch (connectError) {
        console.error('Talk session connect failed:', connectError);
        if (cancelled) return false;

        // The token service answers 503 with a specific reason when the app's
        // LiveKit credentials are refused — show that, not a network message.
        const payload = connectError?.response?.data || {};
        if (payload.code === 'credentials_rejected' || payload.code === 'not_configured') {
          configBlockedRef.current = true;
          if (payload.code === 'not_configured') setSetupRequired(true);
          setError(payload.error || null);
        } else if (payload.code === 'not_checked_in') {
          setError(payload.error || 'Check in on the dashboard before joining the radio.');
        } else if (payload.code === 'quota_exceeded' || payload.code === 'rate_limited') {
          // Out of connection minutes (or the project is throttled): the server's
          // own wording is the useful one, so it goes on screen as-is.
          setError(payload.error || 'The radio server is refusing connections right now. Retrying shortly.');
        } else if (connectError?.status === 401 || connectError?.response?.status === 401) {
          setError('Please sign in again to use the radio.');
        } else {
          // The radio server answers 429 when the project is over its limit, so
          // the panel says that instead of blaming this device's connection.
          const reason = String(connectError?.message || '');
          const rateLimited =
            connectError?.status === 429 || /429|too many requests|rate limit/i.test(reason);
          setError(
            rateLimited
              ? 'The radio server is refusing connections right now. Retrying shortly.'
              : 'Could not reach the radio channel. Check your connection and try again.'
          );
        }
        setTransport(TALK_TRANSPORT.NONE);
        setStatus(TALK_STATUS.DISCONNECTED);
        if (!configBlockedRef.current && !isBrowserOffline()) {
          connectFailuresRef.current += 1;
          const delay = Math.min(5000 * 2 ** (connectFailuresRef.current - 1), 60000);
          nextAttemptRef.current = Date.now() + delay;
          scheduleRebuild(delay);
        }
        return false;
      } finally {
        connectingRef.current = false;
      }
    };

    // Direct first, then internet. A device that only *thinks* it is offline
    // (a captive portal, a stale network flag) still gets a join attempt, so the
    // radio never sits on "offline" while the connection is really there.
    const open = async () => {
      setStatus(TALK_STATUS.SEARCHING);
      setError(null);
      if (await startDirect()) return;
      await connectInternet();
    };
    open();

    // Used by the nearby-device poll to promote a session to a direct link.
    upgradeToDirectRef.current = async () => {
      if (localRef.current || !roomRef.current) return;
      const switched = await startDirect();
      if (switched && room.state !== ConnectionState.Disconnected) {
        room.disconnect();
      }
    };

    const onOffline = () => {
      setNetworkOffline(true);
      // Losing data is exactly when a direct link matters most.
      if (!localRef.current) startDirect();
    };
    const onOnline = () => {
      setNetworkOffline(false);
      if (localRef.current) return;
      // A network that just came back deserves an immediate try, whatever the
      // backoff was waiting for.
      nextAttemptRef.current = 0;
      if (room.state === ConnectionState.Disconnected) scheduleRebuild(0);
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    // The radio looks after itself: if the channel drops (signal loss, the phone
    // sleeping, Wi-Fi without internet) it rejoins on its own, forever, without
    // anyone tapping anything.
    const rejoined = () => {
      const current = roomRef.current;
      if (!current || current.state !== ConnectionState.Disconnected) return;
      if (isBrowserOffline() || configBlockedRef.current) return;
      if (Date.now() < nextAttemptRef.current) return;
      scheduleRebuild(0);
    };
    const retryId = setInterval(rejoined, 12000);

    // Coming back to the app (or the screen waking) rejoins immediately instead
    // of waiting for the next retry, and restores sound after a lock screen.
    const wake = () => {
      if (cancelled) return;
      setNetworkOffline(isBrowserOffline());
      if (localRef.current) return;
      const current = roomRef.current;
      if (!current) return;
      if (current.state === ConnectionState.Connected) {
        // Coming back to the app restores everyone who is not actually
        // speaking right now, so a missed release cannot leave the radio quiet.
        let freed = false;
        Array.from(mutedRef.current).forEach((identity) => {
          const remote = current.remoteParticipants.get(identity);
          if (!remote || !remote.isSpeaking) {
            mutedRef.current.delete(identity);
            freed = true;
          }
        });
        if (freed) applyVolume(current, volumeRef.current);
        current.startAudio().then(() => setAudioBlocked(!current.canPlaybackAudio)).catch(() => {});
        return;
      }
      rejoined();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('focus', wake);

    return () => {
      cancelled = true;
      stopAnnounceLoop();
      if (rebuildTimer) clearTimeout(rebuildTimer);
      if (privateTimerRef.current) clearTimeout(privateTimerRef.current);
      privateTimerRef.current = null;
      transmittingRef.current = false;
      setTransmitting(false);
      upgradeToDirectRef.current = null;
      announceRef.current = null;
      clearInterval(retryId);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      releaseMic();
      if (localRef.current) localLink.stop();
      room.disconnect();
      audioContainer.remove();
      if (audioContainerRef.current === audioContainer) audioContainerRef.current = null;
      if (roomRef.current === room) roomRef.current = null;
    };
  }, [channelId, sessionKey, releaseMic]);

  // Nearby-device awareness, and a chance to move onto a direct link the
  // moment one becomes reachable.
  useEffect(() => {
    if (!channelId) return undefined;
    const id = setInterval(async () => {
      if (!localLink.isAvailable()) return;
      await upgradeToDirectRef.current?.();
      if (!localRef.current) return;
      const peers = await localLink.peers();
      setNearbyPeers(peers);
      setParticipants(peers.map(mapPeer));
      setStatus(peers.length ? TALK_STATUS.ONLINE : TALK_STATUS.SEARCHING);
      // Polled often enough that whoever is talking on the direct link shows
      // on the talker panel while they are still speaking.
    }, 2000);
    return () => clearInterval(id);
  }, [channelId]);

  const startTransmitting = useCallback(async () => {
    if (transmittingRef.current) return;
    if (!channelId) return;
    if (micLocked) {
      setError('A team leader muted your microphone. Ask them to turn it back on.');
      return;
    }

    if (localRef.current) {
      transmittingRef.current = true;
      setTransmitting(true);
      const ok = await localLink.transmit(true);
      if (!ok) {
        transmittingRef.current = false;
        setTransmitting(false);
      }
      return;
    }

    const room = roomRef.current;
    if (!room || room.state === ConnectionState.Disconnected) {
      // Pressing talk is the member asking for the channel back: rejoin right
      // away instead of waiting for the next retry.
      setError(null);
      nextAttemptRef.current = 0;
      if (isBrowserOffline()) {
        setError('The radio is offline. Try again when a connection is back.');
      } else {
        setSessionKey((key) => key + 1);
      }
      return;
    }

    transmittingRef.current = true;
    setTransmitting(true);
    if (idleMicTimerRef.current) {
      clearTimeout(idleMicTimerRef.current);
      idleMicTimerRef.current = null;
    }
    try {
      // Sound playback is not needed to talk, so it never holds the press up.
      room.startAudio().then(() => setAudioBlocked(!room.canPlaybackAudio)).catch(() => {});
      // A private contact is announced before the microphone opens so nobody
      // hears the first word. On the whole channel nobody is silenced, so the
      // press does not wait on it.
      if (normalizeAudience(audienceRef.current).length > 0) {
        await announceRef.current?.(audienceRef.current);
        // A private press waits a beat, so every other device has already cut
        // this voice off before the microphone opens.
        await new Promise((resolve) => setTimeout(resolve, 200));
      } else {
        announceRef.current?.(audienceRef.current);
      }
      startAnnounceLoop();
      const warm = await openMicrophone(room);
      // The button can be released, or the app can lose focus, while the
      // microphone is still opening.
      if (!transmittingRef.current) {
        try {
          await warm.publication?.mute();
        } catch (_) {}
        stopAnnounceLoop();
        announceRef.current?.('none');
        keepMicReady();
        return;
      }
      try {
        await warm.publication?.unmute();
      } catch (_) {
        /* the track is already live */
      }

      // Members standing by on this channel get an alert, so someone whose app
      // is closed still learns that the channel is being used. A private
      // contact stays private, so it never rings the rest of the channel.
      const now = Date.now();
      if (now - lastAlertRef.current > 90000 && normalizeAudience(audienceRef.current).length === 0) {
        lastAlertRef.current = now;
        const listening = Array.from(room.remoteParticipants.values()).map(
          (participant) => String(participant.identity || '').split('#')[0]
        );
        base44.functions
          .invoke('notifyRadioTransmission', { channel_id: channelId, exclude_emails: listening })
          .catch(() => {});
      }
    } catch (micError) {
      console.error('Could not open the microphone:', micError);
      transmittingRef.current = false;
      setTransmitting(false);
      setError('Microphone access is required to talk. Allow the microphone and try again.');
    }
  }, [channelId, openMicrophone, keepMicReady, micLocked]);

  // A leader turns another member's microphone off (a hot mic left open on the
  // channel) or back on, from their own phone.
  const setMemberMic = useCallback(async (email, muted) => {
    const room = roomRef.current;
    const target = String(email || '').split('#')[0].toLowerCase();
    if (!room || !target) return false;
    try {
      await room.localParticipant.publishData(
        new TextEncoder().encode(
          JSON.stringify({ target_email: target, muted: !!muted, by: 'A team leader' })
        ),
        { reliable: true, topic: 'radio-mic-control' }
      );
      return true;
    } catch (_) {
      return false;
    }
  }, []);

  // A leader removes a member from the channel: that device's radio leaves it
  // and lands back on the channel list, where the member can rejoin.
  const kickMember = useCallback(async (email) => {
    const room = roomRef.current;
    const target = String(email || '').split('#')[0].toLowerCase();
    if (!room || !target) return false;
    try {
      await room.localParticipant.publishData(
        new TextEncoder().encode(
          JSON.stringify({ target_email: target, by: 'A team leader' })
        ),
        { reliable: true, topic: 'radio-kick' }
      );
      return true;
    } catch (_) {
      return false;
    }
  }, []);

  // A leader resets a member's radio: that device drops off the channel and
  // rejoins it by itself, which clears a stuck or hot microphone without
  // leaving the member off the channel.
  const resetMember = useCallback(async (email) => {
    const room = roomRef.current;
    const target = String(email || '').split('#')[0].toLowerCase();
    if (!room || !target) return false;
    try {
      await room.localParticipant.publishData(
        new TextEncoder().encode(
          JSON.stringify({ target_email: target, by: 'A team leader' })
        ),
        { reliable: true, topic: 'radio-reset' }
      );
      return true;
    } catch (_) {
      return false;
    }
  }, []);

  const stopTransmitting = useCallback(async () => {
    if (!transmittingRef.current) return;
    transmittingRef.current = false;
    setTransmitting(false);
    stopAnnounceLoop();
    if (localRef.current) {
      await localLink.transmit(false);
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    const warm = warmMicRef.current;
    if (warm?.publication) {
      // Muted, not closed: the next press talks straight away.
      try {
        await warm.publication.mute();
      } catch (_) {}
    } else {
      try {
        await room.localParticipant.setMicrophoneEnabled(false);
      } catch (_) {}
    }
    // Release everyone the transmission was holding silent.
    announceRef.current?.('none');
    keepMicReady();
    // Keep the channel playing for this device: talking to one person never
    // costs the background audio of everyone else.
    room.startAudio().then(() => setAudioBlocked(!room.canPlaybackAudio)).catch(() => {});
  }, [keepMicReady]);

  // Safety net: the microphone never stays open if the finger lifts outside the
  // button or the app loses focus mid-transmission.
  useEffect(() => {
    if (!transmitting) return undefined;
    const stop = () => stopTransmitting();
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
    };
  }, [transmitting, stopTransmitting]);

  // Browsers hold audio back until a tap; this releases it on the user's gesture.
  const resumeAudio = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.startAudio();
    } catch (_) {
      /* the browser refused; the prompt stays visible */
    }
    setAudioBlocked(!room.canPlaybackAudio);
  }, []);

  const setVolume = useCallback((value) => {
    volumeRef.current = value;
    applyVolume(roomRef.current, value);
  }, []);

  // Who hears this device: nothing picked (or 'everyone') is the whole channel,
  // a member email or a list of them is a temporary private contact.
  const setAudience = useCallback((value) => {
    const next = normalizeAudience(value);
    audienceRef.current = next;
    setAudienceState(next);
    setPrivateFrom(null);
    if (transmittingRef.current) announceRef.current?.(next);
  }, []);

  // A private contact is a private channel: it stays exactly as chosen — even
  // when that member's app is closed or they are on another channel — until
  // the member picks Everyone themselves. Nothing here drifts back on its own.

  return {
    status,
    audience,
    privateFrom,
    transport,
    networkOffline,
    participants,
    activeSpeakerIds,
    talkerIds,
    transmitting,
    nearbyPeers,
    setupRequired,
    error,
    startTransmitting,
    stopTransmitting,
    warmMicrophone,
    micLocked,
    setMemberMic,
    kickMember,
    resetMember,
    setAudience,
    setVolume,
    micBoost,
    setMicBoost,
    micBoostMax: MIC_BOOST_MAX,
    audioBlocked,
    resumeAudio,
    audioOutputs,
    outputDeviceId,
    selectOutput,
    audioInputs,
    inputDeviceId,
    selectInput,
    canPickOutput: canPickOutput(),
  };
}