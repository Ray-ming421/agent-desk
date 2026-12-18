import Cocoa
import ApplicationServices
func fail(_ msg:String)->Never{FileHandle.standardError.write(Data(msg.utf8));exit(1)}
func attr(_ el:AXUIElement,_ key:String)->AnyObject?{var v:CFTypeRef?;return AXUIElementCopyAttributeValue(el,key as CFString,&v) == .success ? v : nil}
func walk(_ root:AXUIElement,_ visit:(AXUIElement)->Void){
 var queue=[root],n=0
 while let el=queue.popLast(),n<16000{n+=1;visit(el);queue.append(contentsOf:(attr(el,"AXChildren") as? [AXUIElement] ?? []).reversed())}
}
guard AXIsProcessTrusted(),let app=NSWorkspace.shared.runningApplications.first(where:{["trae","trae cn","trae cn 2"].contains(($0.localizedName ?? "").lowercased()) && $0.activationPolicy == .regular}) else{fail("请打开 TRAE 并授权辅助功能")}
let root=AXUIElementCreateApplication(app.processIdentifier)
AXUIElementSetAttributeValue(root,"AXManualAccessibility" as CFString,kCFBooleanTrue)
guard let w=attr(root,"AXFocusedWindow") else{fail("TRAE 没有聊天窗口")}
let window=w as! AXUIElement
func center(_ el:AXUIElement)->CGPoint?{
 guard let pos=attr(el,"AXPosition"),let size=attr(el,"AXSize") else{return nil}
 var p=CGPoint.zero,s=CGSize.zero
 AXValueGetValue(pos as! AXValue,.cgPoint,&p);AXValueGetValue(size as! AXValue,.cgSize,&s)
 guard s.width>10,s.height>5 else{return nil}
 return CGPoint(x:p.x+s.width/2,y:p.y+s.height/2)
}
func hit(_ el:AXUIElement)->Bool{
 guard let p=center(el) else{return false}
 var target:AXUIElement?
 AXUIElementCopyElementAtPosition(root,Float(p.x),Float(p.y),&target)
 for _ in 0..<6{guard let t=target else{return false};if CFEqual(t,el){return true};guard let v=attr(t,"AXParent") else{return false};target=(v as! AXUIElement)}
 return false
}
func findInput()->AXUIElement?{
 guard let fw=attr(root,"AXFocusedWindow") else{return nil}
 let win=fw as! AXUIElement
 var found=[AXUIElement]()
 walk(win){if (attr($0,"AXDOMClassList") as? [String])?.contains("chat-input-v2-input-box-editable")==true{found.append($0)}}
 return found.first(where:hit) ?? found.first
}
guard let initial=findInput() else{fail("请打开 TRAE 聊天面板")}
if CommandLine.arguments.contains("--probe"){print("ready");exit(0)}
let job=try JSONDecoder().decode([String:String].self,from:FileHandle.standardInput.readDataToEndOfFile())
guard let prompt=job["prompt"],let begin=job["begin"],let end=job["end"] else{fail("无效任务")}
guard (attr(initial,"AXValue") as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else{fail("TRAE 输入框有未发送的草稿")}
// macOS 只把键盘事件发给前台应用，所以必须先激活 TRAE；
// 发送确认后立刻用 open -b 把焦点还给原来的应用，让跳转只闪现一瞬。
// 注意：NSRunningApplication.activate 在新版 macOS 上会被忽略，只有 open -b 可靠。
let previous=NSWorkspace.shared.frontmostApplication
func openApp(_ bundleId:String?,_ path:String?){
 let p=Process(); p.executableURL=URL(fileURLWithPath:"/usr/bin/open")
 if let b=bundleId,!b.isEmpty{p.arguments=["-b",b]}else if let s=path{p.arguments=[s]}else{return}
 try? p.run(); p.waitUntilExit()
}
func activateTrae(){
 if NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier{return}
 if let b=app.bundleIdentifier,!b.isEmpty{openApp(b,nil)}else{openApp(nil,app.bundleURL?.path)}
 let t0=Date()
 while Date().timeIntervalSince(t0)<3{if NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier{return};Thread.sleep(forTimeInterval:0.03)}
}
func restoreFocus(){
 guard let prev=previous,prev.processIdentifier != app.processIdentifier else{return}
 if NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier{return}
 if let b=prev.bundleIdentifier,!b.isEmpty{openApp(b,prev.bundleURL?.path)}else{prev.activate(options:[])}
}
func key(_ code:CGKeyCode,_ flags:CGEventFlags=[]){
 for down in [true,false]{let e=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down);e?.flags=flags;e?.postToPid(app.processIdentifier)}
}
activateTrae()
let input=findInput() ?? initial
func focused()->Bool{guard let el=attr(root,"AXFocusedUIElement") else{return false};return CFEqual(el,input)}
AXUIElementSetAttributeValue(input,"AXFocused" as CFString,kCFBooleanTrue)
Thread.sleep(forTimeInterval:0.15)
if !focused(),let point=center(input){
 for kind:CGEventType in [.leftMouseDown,.leftMouseUp]{CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:point,mouseButton:.left)?.postToPid(app.processIdentifier)}
 Thread.sleep(forTimeInterval:0.25)
}
guard focused() else{restoreFocus();fail("无法聚焦 TRAE 输入框")}
let pb=NSPasteboard.general
let backup=(pb.pasteboardItems ?? []).map{ item in item.types.compactMap{type in item.data(forType:type).map{(type,$0)}}}
pb.clearContents();pb.setString(prompt,forType:.string)
let change=pb.changeCount
key(9,.maskCommand)
func inserted()->Bool{(attr(input,"AXValue") as? String)?.contains(String(prompt.suffix(36)))==true}
for _ in 0..<45{if inserted(){break};Thread.sleep(forTimeInterval:0.1)}
if change==pb.changeCount{pb.clearContents();pb.writeObjects(backup.map{entries in let item=NSPasteboardItem();for (t,d) in entries{item.setData(d,forType:t)};return item})}
guard focused(),inserted() else{restoreFocus();fail("未确认任务写入，已停止发送")}
key(36)
func sent()->Bool{
 let v=attr(input,"AXValue") as? String ?? ""
 return v.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || !v.contains(String(prompt.suffix(36)))
}
var delivered=false
for _ in 0..<30{if sent(){delivered=true;break};Thread.sleep(forTimeInterval:0.05)}
restoreFocus()
guard delivered else{fail("未能确认 TRAE 已发送，请检查输入框")}
while true{
 var lines=[String]()
 walk(window){if attr($0,"AXRole") as? String=="AXStaticText",let s=attr($0,"AXValue") as? String{lines.append(s)}}
 let text=lines.joined(separator:"\n")
 if let a=text.range(of:begin),let b=text.range(of:end,range:a.upperBound..<text.endIndex){
 let reply=text[a.upperBound..<b.lowerBound].trimmingCharacters(in:.whitespacesAndNewlines)
 if !reply.isEmpty{print(reply);exit(0)}
 }
 Thread.sleep(forTimeInterval:1)
}
