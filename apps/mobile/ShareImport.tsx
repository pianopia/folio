import React, { useEffect, useState } from "react";
import { Image, Modal, Pressable, SafeAreaView, ScrollView, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import * as LegacyFileSystem from "expo-file-system/legacy";
import * as Crypto from "expo-crypto";
import type { Group } from "@folio/shared";
import { type BurstItem } from "./burstQueue";
import { getSharedQueue } from "./burstQueueRuntime";
import { shareRecords, type ShareRecord, type SharedFile } from "./sharePayload";

const PENDING_KEY = "folio-share-import-pending-v1";
export async function discardRetainedSharedFiles() {
  const raw = await AsyncStorage.getItem(PENDING_KEY);
  const files = JSON.parse(raw || "[]") as ShareRecord[];
  for (const item of files) {
    const file = new File(item.uri);
    if (file.exists) file.delete();
  }
  await AsyncStorage.removeItem(PENDING_KEY);
}

export async function retainSharedFiles(files: SharedFile[]) {
  const incoming = shareRecords(files, Crypto.randomUUID, Date.now());
  const directory = new Directory(Paths.document, "share-uploads");
  directory.create({ intermediates: true, idempotent: true });
  const retained: ShareRecord[] = [];
  for (const item of incoming) {
    const name = `${item.id}-${item.filename.replace(/[^\p{L}\p{N}._-]/gu, "_")}`;
    const destination = new File(directory, name);
    await LegacyFileSystem.copyAsync({ from: item.uri, to: destination.uri });
    retained.push({ ...item, uri: destination.uri, size: destination.size || item.size });
  }
  const old = JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) || "[]") as ShareRecord[];
  const all = [...old, ...retained];
  await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(all));
  return all;
}

export default function ShareImport({ groups, userId, visible, notice, onClose, onDiscard, onEnqueued }: {
  groups: Group[]; userId: string; visible: boolean; notice?: string; onClose: () => void; onDiscard: () => void; onEnqueued: () => void;
}) {
  const [items, setItems] = useState<ShareRecord[]>([]);
  const [groupId, setGroupId] = useState("");
  const [enqueued, setEnqueued] = useState(false);
  const [queueItems, setQueueItems] = useState<BurstItem[]>([]);
  const queue = getSharedQueue();
  useEffect(() => { if (visible) { setEnqueued(false); void AsyncStorage.getItem(PENDING_KEY).then((value) => setItems(JSON.parse(value || "[]"))); } }, [visible]);
  useEffect(() => {
    const unsubscribe = queue.subscribe(setQueueItems);
    setQueueItems(queue.getItems());
    void queue.restore();
    return unsubscribe;
  }, [queue]);
  async function enqueue() {
    if (!groupId || !userId || !items.length) return;
    for (const item of items) await queue.enqueue({ ...item, userId, groupId, collection: `共有 ${new Date(item.createdAt).toLocaleDateString("ja-JP")}` });
    await AsyncStorage.removeItem(PENDING_KEY);
    setItems([]);
    setEnqueued(true);
    onEnqueued();
  }
  const counts = { 待機: 0, 送信中: 0, 完了: 0, 失敗: 0 };
  queueItems.filter((item) => item.userId === userId).forEach((item) => counts[item.status]++);
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={{ flex: 1, backgroundColor: "#f8f8f3", padding: 20 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}><Text style={{ fontSize: 21, fontWeight: "700", color: "#263321" }}>写真を共有</Text><Pressable onPress={onClose}><Text style={{ fontSize: 17, color: "#42683a" }}>閉じる</Text></Pressable></View>
      {!!notice && <Text style={{ color: "#9a342c", marginTop: 12 }}>{notice}</Text>}
      {items.length ? <>
        <Text style={{ color: "#52604b", marginVertical: 14 }}>{items.length}枚の写真を元の画質でアップロードします。保存先グループを選んでください。</Text>
        <ScrollView horizontal style={{ maxHeight: 90 }}>{items.map((item) => <Image key={item.id} source={{ uri: item.uri }} style={{ width: 74, height: 74, marginRight: 8, borderRadius: 6 }} />)}</ScrollView>
        <ScrollView style={{ marginTop: 16 }} contentContainerStyle={{ gap: 10 }}>{groups.map((group) => <Pressable key={group.id} onPress={() => setGroupId(group.id)} style={{ padding: 16, borderRadius: 10, backgroundColor: groupId === group.id ? "#dce8d5" : "white" }}><Text style={{ fontSize: 16, color: "#263321" }}>{group.name}　›</Text></Pressable>)}</ScrollView>
        {!groups.length && <Text style={{ color: "#8a402f", marginTop: 12 }}>書き込み可能なグループがありません。</Text>}
        <Pressable disabled={!groupId} onPress={() => void enqueue()} style={{ padding: 16, backgroundColor: groupId ? "#597d4d" : "#aaa", borderRadius: 10, marginTop: 12 }}><Text style={{ textAlign: "center", color: "white", fontWeight: "700" }}>アップロードを開始</Text></Pressable>
        <Pressable onPress={onDiscard} style={{ padding: 10, alignSelf: "center" }}><Text style={{ color: "#9a342c" }}>共有した写真を破棄</Text></Pressable>
      </> : <Text style={{ marginTop: 18, color: "#52604b" }}>{enqueued ? "共有した写真をアップロードキューに追加しました。" : "共有した写真を読み込んでいます…"}</Text>}
      <Text style={{ marginTop: 16, color: "#52604b" }}>待機 {counts.待機}　送信中 {counts.送信中}　完了 {counts.完了}　失敗 {counts.失敗}</Text>
      {queueItems.filter((item) => item.userId === userId && item.status === "失敗").map((item) => <View key={item.id} style={{ flexDirection: "row", gap: 12, paddingVertical: 8 }}><Text style={{ flex: 1, color: "#9a342c" }} numberOfLines={2}>{item.filename}: {item.lastError}</Text><Pressable onPress={() => void queue.retry(item.id)}><Text style={{ color: "#42683a" }}>再試行</Text></Pressable><Pressable onPress={() => void queue.discard(item.id)}><Text style={{ color: "#9a342c" }}>破棄</Text></Pressable></View>)}
    </SafeAreaView>
  </Modal>;
}
