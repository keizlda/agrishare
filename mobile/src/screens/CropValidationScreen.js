import { useEffect, useRef, useState } from "react";
import { Alert, Image, Linking, Modal, PixelRatio, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import * as ImagePicker from "expo-image-picker";
import { WebView } from "react-native-webview";
import { captureRef } from "react-native-view-shot";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Pill from "../components/Pill";
import { colors, radius, shadows, sizes } from "../theme";
import { useAuth } from "../context/AuthContext";
import { submitCropValidation, uploadCropPhoto } from "../lib/api/cropValidation";
import { listMyDistributions } from "../lib/api/distributions";
import { formatDate, formatDateLong, formatDateTime, maskTypedDate, todayIso, typedToIso } from "../lib/dates";
import { friendlyError } from "../lib/friendlyError";
import { backToValidation, setFlash } from "../lib/flash";
import { FAR_THRESHOLD_KM, accuracyRating, compassLabel, distanceFromCenter, mapEmbedHtml, withTimeout } from "../lib/geotag";

const CROP_TYPES = ["Rice", "Corn", "Vegetables", "Other"];

// Both the photo and GPS geotag are real: the photo comes from the device
// camera via expo-image-picker, and the location from expo-location, each
// gated behind a real native permission prompt before the record is built.
// route.params.resubmit: a rejected submission being sent again — its crop,
// area and planting date are filled in, and the MAO's reason is shown.
export default function CropValidationScreen({ navigation, route }) {
  const insets = useSafeAreaInsets();
  const { farmer } = useAuth();
  const prev = route?.params?.resubmit ?? null;
  // The farmer's most recent received distribution (what they're proving
  // was planted): undefined while loading, null if none yet.
  const [received, setReceived] = useState(undefined);
  const [cropType, setCropType] = useState(prev?.cropType && CROP_TYPES.includes(prev.cropType) ? prev.cropType : prev?.cropType ? "Other" : "Rice");
  // Which farm (only asked when the farmer has more than one).
  const farms = farmer?.farms ?? [];
  const [farmId, setFarmId] = useState(prev?.parcelId ?? farms[0]?.id ?? null);
  const [areaPlanted, setAreaPlanted] = useState(prev?.areaHa != null ? Number(prev.areaHa).toFixed(2) : "0.50");
  // Typed MM/DD/YYYY; plantingIso is the real date it spells, or null.
  const [plantingDate, setPlantingDate] = useState(prev?.plantingIso ? `${prev.plantingIso.slice(5, 7)}/${prev.plantingIso.slice(8, 10)}/${prev.plantingIso.slice(0, 4)}` : "");
  const plantingIso = typedToIso(plantingDate);
  const plantingInFuture = !!plantingIso && plantingIso > todayIso();
  const [remarks, setRemarks] = useState("");
  const [photoCaptured, setPhotoCaptured] = useState(false);
  const [photoPath, setPhotoPath] = useState(null);
  const [photoUri, setPhotoUri] = useState(null);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false);
  const [stampJob, setStampJob] = useState(null);
  const [location, setLocation] = useState(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [photoBoxSize, setPhotoBoxSize] = useState(null);
  const stampRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    listMyDistributions()
      .then((rows) => {
        if (!cancelled) setReceived(rows.find((d) => d.status === "Completed") ?? null);
      })
      .catch(() => {
        if (!cancelled) setReceived(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const checklist = [
    { label: "GPS successfully captured", done: !!location },
    { label: "Geotagged photo uploaded", done: photoCaptured },
    { label: "Commodity has been planted", done: true },
    { label: "Information verified by farmer", done: true },
  ];
  const allDone = checklist.every((c) => c.done);

  async function handleCaptureLocation() {
    setLocatingGps(true);
    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        Alert.alert("Location services off", "Please enable location services on your device and try again.");
        return;
      }
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert(
          "Location permission needed",
          "AgriShare needs access to your location to geotag this crop validation.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings() },
          ]
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const { latitude, longitude } = position.coords;

      let placeLabel = null;
      try {
        const [address] = await withTimeout(Location.reverseGeocodeAsync({ latitude, longitude }), 8000);
        if (address) {
          const locality = address.city || address.district || address.subregion;
          const region = address.region || address.country;
          placeLabel = [locality, region].filter(Boolean).join(", ") || null;
        }
      } catch {
        // Reverse geocoding is a label nicety, not required for a valid geotag.
      }

      let bearing = null;
      try {
        const heading = await withTimeout(Location.getHeadingAsync(), 5000);
        const deg = heading.trueHeading >= 0 ? heading.trueHeading : heading.magHeading;
        if (deg != null && deg >= 0) bearing = deg;
      } catch {
        // Compass bearing is a label nicety, not required for a valid geotag.
      }

      setLocation({
        latitude,
        longitude,
        accuracy: position.coords.accuracy,
        placeLabel,
        bearing,
        distanceKm: distanceFromCenter(farmer?.barangayCenter, latitude, longitude),
        capturedAt: formatDateTime(new Date(position.timestamp)),
      });
    } catch (err) {
      Alert.alert("Couldn't get your location", friendlyError(err, "Your location couldn't be read. Go outside or near a window and try again."));
    } finally {
      setLocatingGps(false);
    }
  }

  function handleOpenMap() {
    if (!location) return;
    const query = `${location.latitude},${location.longitude}`;
    const url = Platform.select({
      ios: `maps:0,0?q=Crop Validation Location@${query}`,
      android: `geo:0,0?q=${query}(Crop Validation Location)`,
      default: `https://www.google.com/maps/search/?api=1&query=${query}`,
    });
    Linking.openURL(url).catch(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`));
  }

  async function handleCapturePhoto() {
    if (!location) {
      Alert.alert("Capture your location first", "Please capture your GPS location before taking a photo, so it can be geotagged and stamped.");
      return;
    }
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Camera permission needed",
          "AgriShare needs access to your camera to take a proof-of-planting photo.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings() },
          ]
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ quality: 0.7 });
      if (result.canceled) return;

      setStampJob({ uri: result.assets[0].uri });
    } catch (err) {
      Alert.alert("Photo not taken", friendlyError(err, "The camera couldn't take the photo. Please try again."));
    }
  }

  // Also doubles as the recovery path if uploadCropPhoto fails after a
  // successful capture: photoUri stays set but photoCaptured never flips to
  // true, so Retake is the only way back in rather than a dead end.
  function handleRetakePhoto() {
    setPhotoUri(null);
    setPhotoPath(null);
    setPhotoCaptured(false);
    handleCapturePhoto();
  }

  // Runs once the live stamp preview (raw photo + data overlay, rendered
  // right in the visible photo box so the farmer can see it happen) has
  // fully rendered — signaled by the Image's onLoadEnd, since the Text nodes
  // around it lay out synchronously but the bitmap decode doesn't. Flattens
  // that same view into a single JPEG and uploads *that*, so the geotag
  // travels with the image itself instead of living only in form fields.
  //
  // Confirmed live on a real device: the on-screen preview shows the real
  // photo correctly, then visibly "blinks" to a dark result the instant
  // this capture replaces it — so the Image layer itself isn't rendering
  // in the snapshot, while sibling text/color layers (the stamp box) do.
  // That's react-native-view-shot's own documented failure mode for a
  // ref'd view sized only by StyleSheet.absoluteFillObject (anchors, no
  // concrete width/height of its own) — the fix is giving captureRef
  // explicit pixel dimensions instead of letting it infer them, via the
  // photo box's own measured onLayout size. The delay stays too, since
  // it's a real, separate mitigation for slow decode on a large photo.
  async function handleStampReady() {
    await new Promise((resolve) => setTimeout(resolve, 400));
    try {
      // captureRef's width/height options are physical pixels, but
      // onLayout reports logical/CSS pixels — without scaling by the
      // device's pixel ratio, the output comes out shrunk to the logical
      // size (confirmed live: colors fixed, but the photo got noticeably
      // smaller/blurrier than before this option was added).
      const uri = await captureRef(stampRef, {
        format: "jpg",
        quality: 0.85,
        result: "tmpfile",
        ...(photoBoxSize
          ? {
              width: Math.round(photoBoxSize.width * PixelRatio.get()),
              height: Math.round(photoBoxSize.height * PixelRatio.get()),
            }
          : {}),
      });
      setStampJob(null);
      setPhotoUri(uri);
      const path = await uploadCropPhoto(farmer.farmerId, uri);
      setPhotoPath(path);
      setPhotoCaptured(true);
    } catch (err) {
      setStampJob(null);
      Alert.alert("Photo not saved", friendlyError(err, "The photo couldn't be saved. Please retake it."));
    }
  }

  function handleSubmit() {
    if (!location) {
      Alert.alert("Incomplete", "Please capture your GPS location before submitting.");
      return;
    }
    if (!allDone) {
      Alert.alert("Incomplete", "Please capture a crop photo before submitting.");
      return;
    }
    if (!plantingIso || plantingInFuture) {
      Alert.alert(
        "Check the planting date",
        plantingInFuture ? "The planting date can't be after today." : "Enter the planting date as month, day, year — for example 01/17/2026.",
      );
      return;
    }
    if (location.distanceKm > FAR_THRESHOLD_KM) {
      Alert.alert(
        `Far from Barangay ${farmer?.barangay ?? ""}`,
        `Your captured location is about ${location.distanceKm.toFixed(1)} km from Barangay ${farmer?.barangay ?? ""}. Make sure you're at your registered farm before submitting.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Submit Anyway", style: "destructive", onPress: performSubmit },
        ]
      );
      return;
    }
    performSubmit();
  }

  async function performSubmit() {
    setSubmitting(true);
    try {
      const saved = await submitCropValidation({
        farmerId: farmer.farmerId,
        parcelId: farmId,
        photoPath,
        latitude: location.latitude,
        longitude: location.longitude,
        gpsAccuracyMeters: location.accuracy,
        remarks: remarks || `${cropType} · ${areaPlanted} ha · planted ${formatDate(plantingIso)}`,
      });
      setFlash(
        saved.duplicateLocation
          ? "Submitted. This location is very close to another registered farm, so the MAO will review it carefully."
          : prev
            ? "Proof of planting resubmitted for review."
            : "Proof of planting sent for review by the MAO."
      );
      backToValidation(navigation);
    } catch (err) {
      Alert.alert("Not submitted", friendlyError(err, "Your proof of planting couldn't be submitted. Please try again."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <Ionicons name="leaf-outline" size={16} color={colors.primaryDark} />
        <Text style={styles.headerTitle}>Crop Validation</Text>
        <View style={{ flex: 1 }} />
        <Pill status="Pending" label="PENDING VALIDATION" />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {prev && (
          <View style={styles.resubmitBox}>
            <Text style={styles.resubmitLabel}>Reason it was rejected</Text>
            <Text style={styles.resubmitText}>{prev.remarks || "No reason was provided."}</Text>
            <Text style={styles.resubmitHint}>Your earlier details are filled in. Capture your location and a new photo, then submit again.</Text>
          </View>
        )}
        <Card title="Farmer Information" icon="person-outline">
          <InfoRow label="Farmer Name" value={farmer ? `${farmer.firstName} ${farmer.lastName}` : "—"} />
          <InfoRow label="RSBSA Number" value={farmer?.rsbsaNo ?? "—"} />
          <InfoRow label="Barangay" value={farmer?.barangay ?? "—"} />
          <InfoRow
            label="Commodity Received"
            value={received === undefined ? "Loading…" : received ? `${received.item} · ${received.quantity.toLocaleString()} ${received.unit}` : "None yet"}
          />
          <InfoRow label="Distribution Date" value={received ? formatDate(received.date) : "—"} last />
        </Card>

        <Card
          title="Current Location"
          icon="location-outline"
          action={
            location && (
              <TouchableOpacity style={styles.recaptureBtn} onPress={handleCaptureLocation} disabled={locatingGps}>
                <Ionicons name="refresh" size={12} color={colors.primaryDark} />
                <Text style={styles.recaptureText}>{locatingGps ? "Locating…" : "Recapture"}</Text>
              </TouchableOpacity>
            )
          }
        >
          {location ? (
            <>
              <View style={styles.mapFrameWrap}>
                <WebView source={{ html: mapEmbedHtml(location.latitude, location.longitude) }} style={styles.mapFrame} />
              </View>
              <TouchableOpacity style={styles.mapOpenLink} onPress={handleOpenMap}>
                <Ionicons name="open-outline" size={12} color={colors.primaryDark} />
                <Text style={styles.mapOpenLinkText}>Open in Maps app</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity style={styles.mapPlaceholder} onPress={handleCaptureLocation} disabled={locatingGps}>
              <Ionicons name="location" size={22} color={colors.primary} />
              <Text style={styles.mapPlaceholderText}>{locatingGps ? "Locating…" : "Tap to capture"}</Text>
            </TouchableOpacity>
          )}
        </Card>

        <Card title="GPS Geotag" icon="navigate-outline">
          <InfoRow label="Latitude" value={location ? location.latitude.toFixed(6) : "—"} small />
          <InfoRow label="Longitude" value={location ? location.longitude.toFixed(6) : "—"} small />
          <InfoRow label="Place" value={location ? location.placeLabel || "Unknown" : "—"} small />
          <InfoRow label="Captured" value={location ? location.capturedAt : "—"} small />
          <InfoRow
            label="Accuracy"
            value={location ? `±${Math.round(location.accuracy)} m · ${accuracyRating(location.accuracy)}` : "—"}
            small
          />
          <InfoRow
            label="Bearing"
            value={location ? (location.bearing != null ? `${Math.round(location.bearing)}° ${compassLabel(location.bearing)}` : "Unavailable") : "—"}
            small
          />
          <InfoRow
            label="From Barangay"
            value={location?.distanceKm != null ? `${location.distanceKm.toFixed(1)} km` : "—"}
            small
            last
            warn={location && location.distanceKm > FAR_THRESHOLD_KM}
          />
        </Card>

        {location && location.distanceKm > FAR_THRESHOLD_KM && (
          <View style={styles.warningBanner}>
            <Ionicons name="warning" size={16} color={colors.orange} />
            <Text style={styles.warningText}>
              You're ~{location.distanceKm.toFixed(1)} km from Barangay {farmer?.barangay}. Make sure you're at your registered
              farm before submitting — exact parcel coordinates aren't on file, so this compares against the
              barangay's approximate center.
            </Text>
          </View>
        )}

        <Card
          title="Crop Photo (Proof of Planting)"
          icon="camera-outline"
          action={
            photoUri && (
              <TouchableOpacity style={styles.recaptureBtn} onPress={handleRetakePhoto}>
                <Ionicons name="refresh" size={12} color={colors.primaryDark} />
                <Text style={styles.recaptureText}>Retake</Text>
              </TouchableOpacity>
            )
          }
        >
          <TouchableOpacity
            style={[styles.photoBox, (!!photoUri || !!stampJob) && styles.photoBoxFilled]}
            onPress={photoUri ? () => setPhotoViewerOpen(true) : handleCapturePhoto}
            disabled={!!stampJob}
            onLayout={(e) => setPhotoBoxSize(e.nativeEvent.layout)}
          >
            {stampJob && location ? (
              // Live, on-screen: the farmer watches the stamp render onto
              // their actual photo. This exact view is what captureRef
              // flattens, so what they see here is what gets uploaded.
              // Explicit pixel dimensions (measured above), not
              // absoluteFillObject's bare anchors — see handleStampReady.
              <View
                ref={stampRef}
                collapsable={false}
                style={photoBoxSize ? { width: photoBoxSize.width, height: photoBoxSize.height } : StyleSheet.absoluteFillObject}
              >
                <Image
                  source={{ uri: stampJob.uri }}
                  style={StyleSheet.absoluteFillObject}
                  resizeMode="cover"
                  onLoadEnd={handleStampReady}
                />
                <View style={styles.stampBox}>
                  <View style={styles.stampHeaderRow}>
                    <Ionicons name="location" size={9} color="#fff" />
                    <Text style={styles.stampHeaderText}>AGRISHARE CROP VALIDATION</Text>
                  </View>
                  <Text style={styles.stampPlace}>{location.placeLabel || "Unknown location"}</Text>
                  <Text style={styles.stampLine}>
                    {location.latitude.toFixed(6)}°, {location.longitude.toFixed(6)}° · ±{Math.round(location.accuracy)} m
                  </Text>
                  <Text style={styles.stampMeta}>
                    {location.capturedAt} · RSBSA {farmer?.rsbsaNo ?? "—"}
                  </Text>
                </View>
              </View>
            ) : photoUri ? (
              <>
                <Image source={{ uri: photoUri }} style={styles.photoPreview} resizeMode="cover" />
                <View style={styles.viewHintPill}>
                  <Ionicons name="expand-outline" size={11} color="#fff" />
                  <Text style={styles.finalizingPillText}>Tap to view</Text>
                </View>
              </>
            ) : (
              <>
                <Ionicons name="camera" size={26} color={colors.textMuted} />
                <Text style={styles.photoCaption}>{location ? "Tap to take a geotagged photo" : "Capture your GPS location first"}</Text>
              </>
            )}
          </TouchableOpacity>
        </Card>

        <Modal visible={photoViewerOpen} transparent animationType="fade" onRequestClose={() => setPhotoViewerOpen(false)}>
          <TouchableOpacity
            style={styles.viewerBackdrop}
            activeOpacity={1}
            onPress={() => setPhotoViewerOpen(false)}
          >
            <TouchableOpacity style={styles.viewerCloseBtn} onPress={() => setPhotoViewerOpen(false)}>
              <Ionicons name="close" size={22} color="#fff" />
            </TouchableOpacity>
            {photoUri && <Image source={{ uri: photoUri }} style={styles.viewerImage} resizeMode="contain" />}
          </TouchableOpacity>
        </Modal>

        <Card title="Validation Details" icon="document-text-outline">
          {farms.length > 1 && (
            <>
              <Text style={styles.fieldLabel}>Which farm?</Text>
              <View style={styles.chipRow}>
                {farms.map((fm) => (
                  <TouchableOpacity
                    key={fm.id}
                    onPress={() => setFarmId(fm.id)}
                    style={[styles.chip, farmId === fm.id && styles.chipActive]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: farmId === fm.id }}
                  >
                    <Text style={[styles.chipText, farmId === fm.id && styles.chipTextActive]}>
                      Farm {fm.no}{fm.barangay ? ` · ${fm.barangay}` : ""} · {fm.sizeHa.toFixed(2)} ha
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
          <Text style={styles.fieldLabel}>Crop Type</Text>
          <View style={styles.chipRow}>
            {CROP_TYPES.map((c) => (
              <TouchableOpacity key={c} onPress={() => setCropType(c)} style={[styles.chip, cropType === c && styles.chipActive]}>
                <Text style={[styles.chipText, cropType === c && styles.chipTextActive]}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.fieldLabel}>Area Planted (hectares)</Text>
          <TextInput style={styles.input} value={areaPlanted} onChangeText={setAreaPlanted} keyboardType="decimal-pad" />

          <Text style={styles.fieldLabel}>Planting Date (Month / Day / Year)</Text>
          <TextInput
            style={[styles.input, plantingDate.length === 10 && (!plantingIso || plantingInFuture) && styles.inputInvalid]}
            value={plantingDate}
            onChangeText={(text) => setPlantingDate(maskTypedDate(text))}
            placeholder="MM/DD/YYYY"
            placeholderTextColor={colors.textFaint}
            keyboardType="number-pad"
            maxLength={10}
            accessibilityLabel="Planting date, month day year"
          />
          {plantingDate.length === 10 && (
            <Text style={[styles.fieldHint, (!plantingIso || plantingInFuture) && styles.fieldHintError]}>
              {!plantingIso ? "Not a real date. Use MM/DD/YYYY, e.g. 01/17/2026." : plantingInFuture ? "The planting date can't be after today." : `Planted on ${formatDateLong(plantingIso)}`}
            </Text>
          )}

          <Text style={styles.fieldLabel}>Remarks (Optional)</Text>
          <TextInput
            style={[styles.input, { height: 64, textAlignVertical: "top" }]}
            value={remarks}
            onChangeText={setRemarks}
            multiline
            placeholder="Add any notes for the reviewer"
            placeholderTextColor={colors.textFaint}
          />
        </Card>

        <Card title="Validation Checklist" icon="checkbox-outline">
          {checklist.map((c) => (
            <View key={c.label} style={styles.checkRow}>
              <Ionicons
                name={c.done ? "checkmark-circle" : "ellipse-outline"}
                size={16}
                color={c.done ? colors.primary : colors.textMuted}
              />
              <Text style={styles.checkLabel}>{c.label}</Text>
            </View>
          ))}
        </Card>

        <TouchableOpacity style={[styles.submitBtn, (!allDone || submitting) && { opacity: 0.5 }]} onPress={handleSubmit} disabled={submitting}>
          <Ionicons name="send" size={15} color="#fff" />
          <Text style={styles.submitText}>{submitting ? "Submitting…" : "Submit Validation"}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

function Card({ title, icon, children, style, action }) {
  return (
    <View style={[styles.card, style]}>
      <View style={styles.cardHeader}>
        <Ionicons name={icon} size={14} color={colors.primaryDark} />
        <Text style={styles.cardTitle}>{title}</Text>
        {action && <View style={styles.cardHeaderAction}>{action}</View>}
      </View>
      {children}
    </View>
  );
}

// Labels get a fixed 40% of the row, not just their own measured width:
// on some Samsung phones text is drawn wider than it was measured, which
// cut "Barangay" to "Baranga" and dropped the second word of others.
function InfoRow({ label, value, small, last, warn }) {
  return (
    <View style={[styles.infoRow, last && { borderBottomWidth: 0 }]}>
      <Text style={[styles.infoLabel, small && { fontSize: 9.5 }]}>{label}</Text>
      <Text style={[styles.infoValue, small && { fontSize: 11 }, warn && { color: colors.orangeText }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  resubmitBox: { backgroundColor: colors.redBg, borderRadius: radius.md, padding: 12, marginBottom: 12 },
  resubmitLabel: { fontSize: 10.5, fontWeight: "800", color: colors.red, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 3 },
  resubmitText: { fontSize: 12.5, color: colors.text, lineHeight: 18 },
  resubmitHint: { fontSize: 11, color: colors.textMuted, marginTop: 6, lineHeight: 15 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  backBtn: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    borderRadius: sizes.minTouchTarget / 2,
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.card,
  },
  headerTitle: { fontSize: 14.5, fontWeight: "700", color: colors.text },
  content: { padding: 16, paddingBottom: 32 },

  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: 12,
  },

  warningBanner: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: colors.orangeBg,
    borderWidth: 1,
    borderColor: colors.orange,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: 12,
  },
  warningText: { flex: 1, fontSize: 11, color: colors.text, lineHeight: 15.5 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  cardTitle: { fontSize: 12, fontWeight: "700", color: colors.text },
  cardHeaderAction: { marginLeft: "auto" },

  infoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoLabel: { width: "40%", paddingRight: 8, fontSize: 10.5, color: colors.textMuted },
  infoValue: { flex: 1, textAlign: "right", fontSize: 11.5, color: colors.text, fontWeight: "600" },

  mapPlaceholder: {
    height: 110,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  mapPlaceholderText: { fontSize: 11, color: colors.primaryDark, fontWeight: "600", textAlign: "center", paddingHorizontal: 6 },

  mapFrameWrap: {
    height: 200,
    borderRadius: radius.sm,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: colors.border,
  },
  mapFrame: { flex: 1 },
  mapOpenLink: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8, alignSelf: "flex-start" },
  mapOpenLinkText: { fontSize: 11, color: colors.primaryDark, fontWeight: "600" },

  recaptureBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  recaptureText: { fontSize: 10.5, color: colors.primaryDark, fontWeight: "600" },

  photoBox: {
    height: 230,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    overflow: "hidden",
    position: "relative",
  },
  photoBoxFilled: { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderStyle: "solid" },
  photoCaption: { fontSize: 11.5, color: colors.textMuted },
  photoPreview: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },

  finalizingPillText: { color: "#fff", fontWeight: "700", fontSize: 10 },

  viewHintPill: {
    position: "absolute",
    bottom: 8,
    left: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(10,25,15,0.72)",
    borderRadius: radius.pill,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },

  viewerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    alignItems: "center",
    justifyContent: "center",
  },
  viewerCloseBtn: {
    position: "absolute",
    top: 50,
    right: 20,
    zIndex: 1,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  viewerImage: { width: "100%", height: "80%" },

  stampBox: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(10,25,15,0.68)",
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  stampHeaderRow: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 2 },
  stampHeaderText: { color: "rgba(255,255,255,0.85)", fontSize: 7.5, fontWeight: "700", letterSpacing: 0.3 },
  stampPlace: { color: "#fff", fontSize: 11, fontWeight: "800", marginBottom: 1 },
  stampLine: { color: "rgba(255,255,255,0.92)", fontSize: 9, marginBottom: 1 },
  stampMeta: { color: "rgba(255,255,255,0.75)", fontSize: 8 },

  fieldLabel: { fontSize: 10.5, fontWeight: "700", color: colors.textMuted, marginTop: 8, marginBottom: 4 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, color: colors.text, fontWeight: "600" },
  chipTextActive: { color: "#fff" },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
    color: colors.text,
  },
  inputInvalid: { borderColor: colors.red },
  fieldHint: { fontSize: 11, color: colors.textMuted, marginTop: 4 },
  fieldHintError: { color: colors.red },

  checkRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  // flex: 1 — the full width, not just the measured text (see InfoRow).
  checkLabel: { flex: 1, fontSize: 12, color: colors.text },

  submitBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: colors.primary,
    borderRadius: radius.sm,
    paddingVertical: 13,
    marginTop: 4,
  },
  submitText: { color: "#fff", fontWeight: "700", fontSize: 13.5 },
});
