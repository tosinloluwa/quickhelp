<?php
require __DIR__.'/core.php';
qha_start();
header('Content-Type: application/json; charset=utf-8');

try {
    $csrf=$_POST['csrf']??null;
    if ($_SERVER['REQUEST_METHOD']!=='POST'||!is_string($csrf)||!hash_equals($_SESSION['qha_csrf'],$csrf)) {
        qha_fail('Please retry from the sign-in screen.',403);
    }
    if ((int)($_SERVER['CONTENT_LENGTH']??0)>65536) qha_fail('Request too large.',413);
    $user=qha_user();
    if (!$user||!qha_verified($user)) qha_fail('Please sign in and verify your phone first.',401);

    $db=qha_dbs()[1];
    if (!($db instanceof mysqli)) qha_fail('The chat session service is unavailable.',503);
    $db->set_charset('utf8mb4');

    // Register chat before replacing the pending sign-in session.
    $key=$_SESSION['qha_flow2_session_key']??bin2hex(random_bytes(24));
    $chatId=$_SESSION['qha_flow2_chat_id']??($user['id'].'0101L'.$user['username'].'0101L'.time());
    $_SESSION['qha_flow2_session_key']=$key;
    $_SESSION['qha_flow2_chat_id']=$chatId;
    qha_query("INSERT IGNORE INTO sessions (id,name,secret_code,phone,session,code,username,caller_id,status,marker,connectee)
        VALUES (NULL,?,?,?,?,?,?,'','','','')",
        [$user['last_name'],$chatId,$user['phone_no'],$key,$user['code']??'',$user['username']],$db);

    if (isset($_SESSION['qha_pending_user'])||($_SESSION['session']??'')!==$key) {
        qha_activate($user);
        $_SESSION['session']=$key;
        $_SESSION['qha_flow2_session_key']=$key;
        $_SESSION['qha_flow2_chat_id']=$chatId;
    }

    $notification=null;
    $raw=$_POST['notification']??null;
    if (is_string($raw)&&strlen($raw)<=50000) {
        $value=json_decode($raw,true);
        if (is_array($value)&&is_string($value['id']??null)&&is_string($value['title']??null)&&is_string($value['body']??null)) {
            $notification=['id'=>substr($value['id'],0,100),'title'=>substr($value['title'],0,255),
                'body'=>substr($value['body'],0,8000),
                'type'=>is_string($value['type']??null)?substr($value['type'],0,40):'general'];
            $_SESSION['qha_clicked_notification']=$notification;
        }
    }

    $response=[
        'destination'=>($_SESSION['qha_next']??'chat')==='notifications'?'/mobile/notifications.php':'/chat.php',
        'csrf'=>$_SESSION['qha_csrf'],
        'storage'=>['session_user'=>$chatId,'user_session'=>$user['username'],'session_inout'=>'in'],
        'notification'=>$notification,
        'userId'=>(string)$user['id'],
    ];
} catch (QHAMobileError $error) {
    // CSRF rotation after an earlier successful attempt can be recovered with status.
    http_response_code($error->http);
    $response=['error'=>$error->getMessage()];
} catch (Throwable $error) {
    http_response_code(503);
    $response=['error'=>'QuickHelp couldn’t open your session. Please try again.'];
}
session_write_close();
echo json_encode($response,JSON_INVALID_UTF8_SUBSTITUTE);
