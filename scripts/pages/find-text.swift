// Finds words in a picture with the Mac's own text recognition. Nothing leaves this computer.
// find-text <picture> <words> : one JSON line per place: {"text","exact","box":[left,top,width,height]} in percent;
// lines without "box" are the other words of the picture.
import AppKit
import Foundation
import Vision

let words = CommandLine.arguments[2]
/// Thai "am" can be written as one letter or as two; both look the same.
func plain(_ text: String) -> String {
  text.replacingOccurrences(of: "\u{0e4d}\u{0e32}", with: "\u{0e33}").precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines)
}
guard let picture = NSImage(contentsOfFile: CommandLine.arguments[1])?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(3) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["th-TH", "en-US"]
do { try VNImageRequestHandler(cgImage: picture).perform([request]) } catch { exit(4) }

func percent(_ value: Double) -> Double { (value * 10000).rounded() / 100 }
func show(_ text: String, _ exact: Bool, _ box: CGRect?) {
  var line: [String: Any] = ["text": text, "exact": exact]
  if let box { line["box"] = [percent(box.minX), percent(1 - box.maxY), percent(box.width), percent(box.height)] }
  if let data = try? JSONSerialization.data(withJSONObject: line, options: [.withoutEscapingSlashes]) { print(String(data: data, encoding: .utf8)!) }
}
let money = ["฿", "$", "THB", "บาท", " "]
/// "500.00" is not what stands there when the picture says 1,500.00 or (500.00) or -฿500.00.
func cutsNumber(_ text: String, _ range: Range<String.Index>) -> Bool {
  guard words.contains(where: { $0.isNumber }) else { return false }
  var before = text[..<range.lowerBound], start = Substring(words)
  let after = text[range.upperBound...], whole = before
  while let unit = money.first(where: { start.hasPrefix($0) }) { start = start.dropFirst(unit.count) }
  let beside = start.count == words.count
  while let unit = money.first(where: { before.hasSuffix($0) }) { before = before.dropLast(unit.count) }
  if let first = start.first, first.isNumber, let near = before.last {
    // 12 500.00 are two numbers, but a sign counts from further away.
    if whole.count != before.count || !beside { if near == "(" || near == "-" || near == "−" { return true } } else {
    if near.isNumber || near == "(" { return true }
    if near == "," || near == "." { return before.dropLast().last?.isNumber ?? false }
    if near == "-" || near == "−" { return !(before.dropLast().last.map { $0.isNumber || $0.isLetter } ?? false) }
    }
  }
  if let last = words.last, last.isNumber, let near = after.first {
    if near.isNumber || near == "-" || near == "−" { return true }
    if near == "," || near == "." { return after.dropFirst().first?.isNumber ?? false }
  }
  return false
}
for found in request.results ?? [] {
  let readings = found.topCandidates(3)
  guard let first = readings.first else { continue }
  if readings.contains(where: { plain($0.string) == plain(words) }) { show(words, true, found.boundingBox); continue }
  if let reading = readings.first(where: { $0.string.contains(words) }), let range = reading.string.range(of: words), !cutsNumber(reading.string, range), let part = try? reading.boundingBox(for: range) {
    show(words, false, part.boundingBox)
  } else { show(first.string, false, nil) }
}
